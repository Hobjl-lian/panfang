use super::{download::LIMIT, resources, transfer_scheduler as scheduler};
use frontbridge::runtime::AppHandle;
use parking_lot::Mutex;
use pluginsystem::device_transfer::{
    self, DeviceLink, QueueHost, QueuePackage, WriteAuthorization,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use tauri::{Emitter, Manager};
use tokio::sync::mpsc;

const EVENT: &str = "astrobox://pluginsystem/queue-task";
const MAX_TASKS: usize = 128;
const MAX_RESULTS: usize = 32;
static QUEUE: OnceLock<Queue> = OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Pending,
    WaitingDevice,
    Running,
    Installing,
    Succeeded,
    Failed,
    Canceled,
}

impl Status {
    fn query_status(self) -> &'static str {
        match self {
            Self::Pending | Self::WaitingDevice => "queued",
            Self::Running | Self::Installing => "running",
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::Canceled => "canceled",
        }
    }

    fn allows(self, next: Self) -> bool {
        matches!(
            (self, next),
            (
                Self::Pending,
                Self::WaitingDevice | Self::Running | Self::Failed | Self::Canceled
            ) | (
                Self::WaitingDevice,
                Self::Running | Self::Failed | Self::Canceled
            ) | (
                Self::Running,
                Self::Installing | Self::Failed | Self::WaitingDevice
            ) | (Self::Installing, Self::Succeeded | Self::Failed)
        )
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskEvent {
    task_id: String,
    plugin: String,
    status: Status,
    detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<f64>,
    #[serde(flatten)]
    receipt: Option<Receipt>,
}

#[derive(Clone, Serialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
enum Receipt {
    Module { module_id: String, reboot_required: bool },
    Pack { theme_id: String },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueTaskStatus {
    task_id: String,
    status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(flatten)]
    receipt: Option<Receipt>,
}

impl QueueTaskStatus {
    fn new(id: &str, status: Option<Status>) -> Self {
        Self {
            task_id: id.to_owned(),
            status: status.map_or("unknown", Status::query_status),
            error: None,
            receipt: None,
        }
    }
}

struct Task {
    id: String,
    plugin: String,
    addr: String,
    name: String,
    kind: String,
    path: Option<PathBuf>,
    watchface_id: Option<String>,
    package_name: Option<String>,
    auth: Option<WriteAuthorization>,
    generation: Option<u64>,
    // 仅由主窗口直接入队时赋值，插件通道没有传入凭证的入口。
    approval_token: Option<String>,
    firmware: Option<ExactTarget>,
    online: Option<OnlineCanopus>,
    local_bytes: Option<Arc<Vec<u8>>>,
    theme_id: Option<String>,
    receipt: OnceLock<Receipt>,
}

impl Task {
    fn main_approval(&self) -> Option<&str> {
        self.approval_token.as_deref().filter(|_| {
            self.kind == "canopus" && self.auth.is_none() && self.plugin.is_empty()
        })
    }
}

struct ExactTarget {
    pack: bool,
    device_code: String,
    firmware_version: String,
    exact_firmwares: Vec<String>,
}

#[derive(serde::Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum CanopusSource { Free, Paid, Trial, Beta, Local }

struct OnlineCanopus {
    source: CanopusSource,
    trial_file: Option<crate::market::TrialFile>,
    resource_id: String,
    variant_id: String,
}

struct Record {
    task: Arc<Task>,
    status: Status,
    last_progress: Option<std::time::Instant>,
}

impl Record {
    fn can_cancel(&self, plugin: Option<&str>) -> bool {
        plugin.is_none_or(|name| name == self.task.plugin)
            && (self.status == Status::Pending
                || (plugin.is_none() && self.status == Status::WaitingDevice))
    }
}

#[derive(Default)]
struct State {
    records: HashMap<String, Record>,
    devices: HashMap<String, VecDeque<String>>,
    results: VecDeque<QueueTaskStatus>,
}

impl State {
    fn query(&self, id: &str) -> QueueTaskStatus {
        if let Some(record) = self.records.get(id) {
            return QueueTaskStatus::new(id, Some(record.status));
        }
        self.results.iter().rev().find(|r| r.task_id == id).cloned()
            .unwrap_or_else(|| QueueTaskStatus::new(id, None))
    }

    // 与移除活动任务共用一把锁，只保留回执，不延长安装包或授权的生命周期。
    fn finish(&mut self, task: &Task, status: Status, error: Option<String>) {
        self.records.remove(&task.id);
        if self.results.len() >= MAX_RESULTS {
            self.results.pop_front();
        }
        self.results.push_back(QueueTaskStatus {
            task_id: task.id.clone(),
            status: status.query_status(),
            error,
            receipt: if status == Status::Succeeded { task.receipt.get().cloned() } else { None },
        });
    }

    fn push(&mut self, task: Arc<Task>, addr: &str) -> bool {
        let id = task.id.clone();
        self.records.insert(
            id.clone(),
            Record {
                task,
                status: Status::Pending,
                last_progress: None,
            },
        );
        let start_worker = !self.devices.contains_key(addr);
        self.devices
            .entry(addr.to_owned())
            .or_default()
            .push_back(id);
        start_worker
    }

    fn take_next(&mut self, addr: &str) -> Option<Arc<Task>> {
        let ids = self.devices.get_mut(addr)?;
        while let Some(id) = ids.pop_front() {
            if let Some(record) = self.records.get(&id) {
                return Some(Arc::clone(&record.task));
            }
        }
        self.devices.remove(addr);
        None
    }
}

struct Queue {
    app: AppHandle,
    state: Mutex<State>,
    events: mpsc::UnboundedSender<(TaskEvent, Option<u64>)>,
}

impl Queue {
    fn event(&self, task: &Task, status: Status, error: Option<String>, progress: Option<f64>) {
        let event = TaskEvent {
            task_id: task.id.clone(),
            plugin: task.plugin.clone(),
            status,
            detail: task.name.clone(),
            error,
            progress,
            receipt: if status == Status::Succeeded { task.receipt.get().cloned() } else { None },
        };
        let _ = self.app.emit(EVENT, &event);
        let _ = self.events.send((event, task.generation));
    }

    fn enqueue(&'static self, task: Task) -> Result<String, String> {
        let addr = scheduler::normalize_device_addr(&task.addr);
        let id = task.id.clone();
        let mut state = self.state.lock();
        if state.records.len() >= MAX_TASKS {
            return Err("插件安装队列已满".into());
        }
        if task.local_bytes.is_some() && state.records.values().any(|r| r.task.local_bytes.is_some()) {
            return Err("已有本地文件等待安装，请稍后再试".into());
        }
        let task = Arc::new(task);
        self.event(&task, Status::Pending, None, None);
        if state.push(task, &addr) {
            tauri::async_runtime::spawn(self.worker(addr));
        }
        Ok(id)
    }

    fn cancel(&self, id: &str, plugin: Option<&str>) -> bool {
        let mut state = self.state.lock();
        let accepted = state
            .records
            .get(id)
            .is_some_and(|record| record.can_cancel(plugin));
        if !accepted {
            return false;
        }
        let task = Arc::clone(&state.records[id].task);
        let addr = scheduler::normalize_device_addr(&task.addr);
        if let Some(ids) = state.devices.get_mut(&addr) {
            ids.retain(|queued| queued != id);
        }
        state.finish(&task, Status::Canceled, None);
        self.event(&task, Status::Canceled, None, None);
        remove_task_file(&task);
        drop(state);
        scheduler::wake_queue();
        true
    }

    fn change(&self, task: &Task, status: Status, error: Option<String>) -> bool {
        let mut state = self.state.lock();
        let Some(record) = state.records.get_mut(&task.id) else {
            return false;
        };
        if record.status == status {
            return true;
        }
        if !record.status.allows(status) {
            return false;
        }
        record.status = status;
        if matches!(
            status,
            Status::Succeeded | Status::Failed | Status::Canceled
        ) {
            state.finish(task, status, error.clone());
        }
        self.event(task, status, error, None);
        true
    }

    async fn worker(&'static self, addr: String) {
        let mut changes = scheduler::subscribe();
        loop {
            let Some(task) = self.state.lock().take_next(&addr) else {
                return;
            };
            loop {
                if !self.state.lock().records.contains_key(&task.id) {
                    break;
                }
                if let Err(error) = verify_authorization(&task) {
                    self.change(&task, Status::Failed, Some(error));
                    remove_task_file(&task);
                    break;
                }
                let link = match scheduler::xiaomi_link(&addr) {
                    Ok(link) => link,
                    Err(error) if error == scheduler::UNSUPPORTED_VENDOR => {
                        self.change(&task, Status::Failed, Some(error));
                        remove_task_file(&task);
                        break;
                    }
                    Err(_) => {
                        self.change(&task, Status::WaitingDevice, None);
                        let _ = changes.changed().await;
                        continue;
                    }
                };
                let Ok(_lease) = device_transfer::acquire(&addr, Some(&link)).await else {
                    continue;
                };
                if !self.change(&task, Status::Running, None) {
                    break;
                }
                log::info!(
                    "[plugin-queue] start task={} plugin={} kind={}",
                    task.id,
                    task.plugin,
                    task.kind
                );
                let _busy = crate::conn::busy_guard();
                let result = self.install(&task, &link).await;
                let before_write = self
                    .state
                    .lock()
                    .records
                    .get(&task.id)
                    .is_some_and(|record| record.status == Status::Running);
                if result.as_ref().is_err_and(|e| !scheduler::confirmation_canceled(e))
                    && before_write
                    && device_transfer::verify_link(&addr, Some(&link)).is_err()
                {
                    log::info!(
                        "[plugin-queue] waiting_device task={} plugin={} kind={}",
                        task.id,
                        task.plugin,
                        task.kind
                    );
                    self.change(&task, Status::WaitingDevice, None);
                    continue;
                }
                match result {
                    Ok(()) => {
                        log::info!(
                            "[plugin-queue] succeeded task={} plugin={} kind={}",
                            task.id,
                            task.plugin,
                            task.kind
                        );
                        self.change(&task, Status::Succeeded, None);
                    }
                    Err(error) => {
                        log::warn!(
                            "[plugin-queue] failed task={} plugin={} kind={} err={error}",
                            task.id,
                            task.plugin,
                            task.kind
                        );
                        self.change(&task, Status::Failed, Some(error));
                    }
                };
                remove_task_file(&task);
                break;
            }
        }
    }

    async fn install(&'static self, task: &Arc<Task>, link: &DeviceLink) -> Result<(), String> {
        let addr = link.addr.as_str();
        let mut canopus_data = None;
        let mut pack_data = None;
        let mut exact_version = None;
        let mut verified_manager = None;
        if matches!(task.kind.as_str(), "canopus" | "firmware" | "res_pack") {
            let before = scheduler::firmware(addr).await?;
            let version = current_firmware(&before)?;
            if let Some(target) = &task.firmware {
                verify_target(&before, target)?;
            }
            let main_token = task.main_approval();
            if scheduler::requires_high_risk_write_confirmation(&task.kind) && main_token.is_none() {
                scheduler::confirm_high_risk_write(
                    &self.app,
                    &task.plugin,
                    &task.kind,
                    &task.name,
                    link,
                    version,
                    None,
                )
                .await?;
            }
            exact_version = Some(version.to_owned());
            if matches!(task.kind.as_str(), "res_pack" | "canopus") {
                let pack = task.kind == "res_pack";
                let (target,runtime) = resources::ready(addr, pack).await?;
                device_transfer::verify_link(addr, Some(link))?;
                let (bytes, record) = match (&task.local_bytes, &task.online) {
                    (Some(bytes), None) => (Arc::clone(bytes), None),
                    (None, Some(online)) => {
                        if online.variant_id.starts_with("official-corona-") {
                            if pack || !matches!(online.source, CanopusSource::Free) {
                                return Err("请从官方组件详情安装 Corona".into());
                            }
                            verified_manager = Some(runtime);
                        }
                        let (bytes, rec) = download_canopus(&self.app, task, online, &before, verified_manager.as_ref()).await?;
                        (Arc::new(bytes), rec)
                    }
                    (None, None) => {
                        let path = task.path.as_deref().ok_or("缺少安装包")?;
                        (Arc::new(read_package(path).await?), None)
                    }
                    _ => return Err("安装包来源不明确".into()),
                };
                if pack {
                    let source = resources::prepare_pack(bytes, task.theme_id.clone(), target, task.path.clone()).await?;
                    if crate::bridge::device_free_bytes(addr).await.is_some_and(|free| free < source.expected_bytes) {
                        return Err("手环剩余空间不足，请清理后重新导入".into());
                    }
                    pack_data = Some((source, record));
                } else {
                    if let Some(token) = main_token {
                        device_transfer::verify_link(addr, Some(link))?;
                        scheduler::confirm_high_risk_write(
                            &self.app, &task.plugin, &task.kind, &task.name, link, version,
                            Some((token, bytes.as_slice())),
                        ).await?;
                    }
                    resources::check_module_install(addr, Arc::clone(&bytes), target).await?;
                    canopus_data = Some((bytes, record));
                }
            }
        }
        if let Some(version) = exact_version {
            let after = scheduler::firmware(addr).await?;
            if let Some(target) = &task.firmware {
                verify_target(&after, target)?;
            }
            scheduler::exact_firmware(
                current_firmware(&after)?,
                &version,
                std::slice::from_ref(&version),
            )?;
        }
        let task_for_check = Arc::clone(task);
        let expected_link = link.clone();
        let check = move || {
            if let Some(auth) = &task_for_check.auth {
                auth.verify_for_device(&expected_link.addr, Some(&expected_link))?;
            } else {
                verify_authorization(&task_for_check)?;
                device_transfer::verify_link(&expected_link.addr, Some(&expected_link))?;
            }
            if !self.change(&task_for_check, Status::Installing, None) {
                return Err("安装任务已结束".into());
            }
            Ok(())
        };
        if let Some((data, record)) = canopus_data {
            if let Some(expected) = verified_manager.as_ref() {
                resources::recheck_manager(addr, expected).await?;
                device_transfer::verify_link(addr, Some(link))?;
            }
            let progress_task = Arc::clone(task);
            let progress = Arc::new(move |ratio, _| self.progress(&progress_task, f64::from(ratio)));
            let outcome = corelib::device::canopus::install_native_package_checked(addr, &data, progress, check)
                .await.map_err(resources::module_install_error)?;
            device_transfer::verify_link(addr, Some(link))?;
            let _ = task.receipt.set(Receipt::Module {
                module_id: outcome.module_id.clone(),
                reboot_required: outcome.reboot_required,
            });
            if let Some(mut rec) = record {
                rec.module_id = outcome.module_id;
                crate::market::installed(&self.app.state::<crate::bridge::AppState>(), addr, rec);
            } else {
                crate::market::mark_replaced_locally(&self.app.state::<crate::bridge::AppState>(),
                    addr, crate::market::RuntimeKind::Module, &outcome.module_id);
            }
        } else if let Some((source, record)) = pack_data {
            let progress_task = Arc::clone(task);
            corelib::device::res_pack::install_checked(
                addr.to_owned(),
                source.path.clone(),
                None,
                move |progress| self.progress(&progress_task, f64::from(progress.progress)),
                check,
            ).await.map_err(|_| "未能确认导入结果，请检查手环连接和 Corona 是否正常运行。若正在更新使用中的主题，请先切回默认主题后重试")?;
            device_transfer::verify_link(addr, Some(link))?;
            let _ = task.receipt.set(Receipt::Pack { theme_id: source.theme_id.clone() });
            if let Some(mut rec) = record {
                rec.module_id.clear();
                rec.theme_id = source.theme_id;
                crate::market::installed(&self.app.state::<crate::bridge::AppState>(), addr, rec);
            } else {
                crate::market::mark_replaced_locally(&self.app.state::<crate::bridge::AppState>(),
                    addr, crate::market::RuntimeKind::Theme, &source.theme_id);
            }
        } else {
            let args = xiaomi_install_args(task, addr)?;
            // 此时已持有设备传输锁。表盘与普通安装保持一致，其他资源不走卸载。
            let replaced = if task.kind == "watchface" {
                prepare_watchface_replacement(task, addr, check.clone()).await?
            } else {
                false
            };
            let task = Arc::clone(task);
            let progress: corelib::rpc::Progress = Arc::new(move |value| {
                if let Some(ratio) = value.get("progress").and_then(Value::as_f64) {
                    self.progress(&task, ratio);
                }
            });
            corelib::rpc::install_xiaomi_checked(args, Some(progress), check)
                .await
                .map_err(|e| if replaced {
                    format!("旧表盘已卸载，新表盘安装未完成，请重新安装。\n{e}")
                } else {
                    e.to_string()
                })?;
        }
        device_transfer::verify_link(addr, Some(link))
    }

    fn progress(&self, task: &Task, ratio: f64) {
        let mut state = self.state.lock();
        let Some(record) = state.records.get_mut(&task.id) else {
            return;
        };
        if record.status != Status::Installing
            || record
                .last_progress
                .is_some_and(|last| last.elapsed().as_millis() < 250)
        {
            return;
        }
        record.last_progress = Some(std::time::Instant::now());
        self.event(task, Status::Installing, None, Some(ratio.clamp(0.0, 1.0)));
    }
}

// 只信任宿主私有暂存包里的真实 ID。插件传入的 watchfaceId 是改写请求，不能单独作为删除依据。
fn replacement_target<'a>(
    original: &'a str,
    requested: Option<&str>,
    installed: &[String],
) -> Result<Option<&'a str>, String> {
    let target = requested.unwrap_or(original);
    if !crate::bridge::valid_watchface_id(original) || !crate::bridge::valid_watchface_id(target)
        || original.starts_with("1209") || target.starts_with("1209")
    {
        return Err("表盘文件或编号无效，请重新生成".into());
    }
    if !installed.iter().any(|id| id == target) {
        return Ok(None);
    }
    if target != original {
        return Err("指定的表盘编号已被占用，请换一个编号".into());
    }
    Ok(Some(original))
}

async fn prepare_watchface_replacement(
    task: &Task,
    addr: &str,
    check: impl FnOnce() -> Result<(), String> + Send + 'static,
) -> Result<bool, String> {
    let path = task.path.as_deref().ok_or("缺少表盘安装包")?;
    let data = read_package(path).await?;
    if corelib::device::canopus::package::is_canopus_archive(&data) {
        return Err("此文件不是普通表盘".into());
    }
    let (bin, archive) = if data.starts_with(b"PK") {
        let bin = crate::bridge::extract_install_watchface_bin(&data)
            .ok_or("表盘文件不完整，请重新生成")?;
        (bin, Some(data))
    } else {
        (data, None)
    };
    let can_replace = crate::watchface_bin::parse_header(&bin).is_ok()
        && !crate::watchface_bin::is_native_app_bin(&bin);
    let original = corelib::device::watchface::resolve_xiaomi_watchface_id(addr.to_owned(), bin)
        .await.ok().flatten().ok_or("无法识别表盘编号，请重新生成")?;
    // MWZ 的清单和内层表盘必须指向同一个 ID。
    if let Some(archive) = archive {
        let declared = corelib::device::watchface::resolve_xiaomi_watchface_id(addr.to_owned(), archive)
            .await.ok().flatten();
        if declared.as_ref() != Some(&original) {
            return Err("表盘包中的编号不一致，请重新生成".into());
        }
    }
    let generation = crate::conn::get().and_then(|sup| sup.install_generation(addr));
    let installed = crate::bridge::device_watchface_ids(addr).await
        .map_err(|_| "读不到设备上的表盘列表，请重连后再试")?;
    let Some(id) = replacement_target(&original, task.watchface_id.as_deref(), &installed)? else {
        return Ok(false);
    };
    if !can_replace {
        return Err("无法确认表盘格式，已保留原表盘".into());
    }
    crate::bridge::uninstall_xiaomi_watchface_checked(addr, id, generation, None, check)
        .await.map_err(|_| "未能确认旧表盘已卸载，请检查设备连接后重试")?;
    Ok(true)
}

fn xiaomi_install_args(task: &Task, addr: &str) -> Result<Value, String> {
    let path = task.path.as_ref().ok_or("缺少插件安装包")?;
    let res_type = match task.kind.as_str() {
        "watchface" => 16,
        "firmware" => 32,
        "quickapp" => 64,
        _ => return Err("未知的插件安装类型".into()),
    };
    let package_name = task.package_name.as_deref();
    if res_type == 64 && package_name.is_none() {
        return Err("无法识别小米快应用，请重新下载安装包".into());
    }
    Ok(json!({
        "addr": addr, "path": path, "resType": res_type,
        "watchfaceId": &task.watchface_id, "packageName": package_name,
    }))
}

fn quickapp_package_name(
    path: &std::path::Path,
    explicit: Option<String>,
    legacy: Option<String>,
) -> Result<String, String> {
    use crate::bridge::RpkPackageLookup;

    let file = std::fs::File::open(path).map_err(|_| "无法读取快应用安装包")?;
    let name = match crate::bridge::rpk_package_name_from_reader(file) {
        RpkPackageLookup::Found(package) => explicit.unwrap_or(package),
        RpkPackageLookup::MissingManifest => explicit.or(legacy)
            .ok_or("小米快应用缺少应用信息，请重新下载安装包")?,
        RpkPackageLookup::InvalidArchive(error) | RpkPackageLookup::InvalidManifest(error) => {
            return Err(error);
        }
    };
    let name = name.trim();
    if !device_transfer::valid_quickapp_package_name(name) {
        return Err("小米快应用的应用信息无效，请重新下载安装包".into());
    }
    Ok(name.to_owned())
}

fn queue_task_message(event: &TaskEvent) -> String {
    let status = if event.status == Status::Installing { Status::Running } else { event.status };
    let payload = json!({
        "taskId": event.task_id,
        "status": status,
        "progress": event.progress,
        "errorCode": event.error.as_ref().map(|_| "install_failed"),
        "errorDetail": event.error,
    });
    pluginsystem::api::host::host_plugin_message("queue.task", &payload.to_string())
}

fn verify_authorization(task: &Task) -> Result<(), String> {
    if let Some(auth) = &task.auth {
        auth.verify()?;
    } else if !task.plugin.is_empty() {
        super::lifecycle::check_plugin_allowed(&task.plugin)?;
        if !task.generation.is_some_and(|generation| {
            pluginsystem::plugin::running_generation_matches(&task.plugin, generation)
        }) {
            return Err("关联插件的运行实例已停止".into());
        }
    }
    Ok(())
}

fn remove_task_file(task: &Task) {
    if task.auth.is_some() {
        if let Some(path) = &task.path {
            let _ = std::fs::remove_file(path);
        }
    }
}

async fn read_package(path: &std::path::Path) -> Result<Vec<u8>, String> {
    use tokio::io::AsyncReadExt;
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|_| "无法读取安装包，请重新选择文件")?;
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "未能完整读取安装包")?;
    if bytes.is_empty() {
        return Err("安装包文件为空".into());
    }
    if bytes.len() as u64 > LIMIT {
        return Err("安装包超出大小限制".into());
    }
    Ok(bytes)
}

pub(super) fn setup(app: &AppHandle) -> Result<(), String> {
    let (events, mut receiver) = mpsc::unbounded_channel();
    QUEUE
        .set(Queue {
            app: app.clone(),
            state: Mutex::new(State::default()),
            events,
        })
        .map_err(|_| "可信安装队列已初始化")?;
    tauri::async_runtime::spawn(async move {
        while let Some((event, generation)) = receiver.recv().await {
            if let Some(generation) = generation {
                super::lifecycle::emit_queue_message(
                    &event.plugin,
                    generation,
                    queue_task_message(&event),
                )
                .await;
            }
        }
    });
    device_transfer::set_queue_host(QueueHost {
        enqueue: |package| Box::pin(enqueue_plugin(package)),
        cancel: |id, plugin| {
            QUEUE
                .get()
                .is_some_and(|queue| queue.cancel(id, Some(plugin)))
        },
        selected: || crate::conn::get()?.desired_addr(crate::conn::DevBrand::Xiaomi),
    })
    .map_err(|e| e.to_string())?;
    pluginsystem::set_queue_host_ready(true);
    Ok(())
}

async fn enqueue_plugin(package: QueuePackage) -> Result<String, String> {
    let queue = QUEUE.get().ok_or("可信安装队列未初始化")?;
    if matches!(scheduler::xiaomi_link(&package.addr), Err(error) if error == scheduler::UNSUPPORTED_VENDOR)
    {
        return Err(scheduler::UNSUPPORTED_VENDOR.into());
    }
    enqueue_plugin_package(package, |task| queue.enqueue(task)).await
}

async fn enqueue_plugin_package(
    mut package: QueuePackage,
    enqueue: impl FnOnce(Task) -> Result<String, String>,
) -> Result<String, String> {
    let package_name = if package.kind == "quickapp" {
        let path = package.path.clone();
        let explicit = package.package_name.take();
        let legacy = package.watchface_id.take();
        Some(tokio::task::spawn_blocking(move || quickapp_package_name(&path, explicit, legacy))
            .await.map_err(|error| error.to_string())??)
    } else {
        None
    };
    package.authorization.verify()?;
    let plugin = package.authorization.plugin.clone();
    let generation = package.authorization.runtime_generation;
    enqueue(Task {
        id: uuid::Uuid::new_v4().to_string(),
        plugin,
        addr: package.addr,
        name: package.name,
        kind: package.kind,
        path: Some(package.path),
        watchface_id: package.watchface_id,
        package_name,
        auth: Some(package.authorization),
        generation: Some(generation),
        approval_token: None,
        firmware: None,
        online: None,
        local_bytes: None,
        theme_id: None,
        receipt: OnceLock::new(),
    })
}

#[tauri::command]
pub fn plugin_queue_task_status(
    window: super::MainWindow,
    task_id: String,
) -> Result<QueueTaskStatus, String> {
    super::require_main(&window)?;
    Ok(match QUEUE.get() {
        Some(queue) => queue.state.lock().query(&task_id),
        None => QueueTaskStatus::new(&task_id, None),
    })
}

#[tauri::command]
pub fn plugin_cancel_queue_task(
    window: super::MainWindow,
    task_id: String,
) -> Result<bool, String> {
    super::require_main(&window)?;
    Ok(QUEUE
        .get()
        .is_some_and(|queue| queue.cancel(&task_id, None)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanopusQueued {
    task_id: String,
    message: &'static str,
}

#[tauri::command]
pub async fn plugin_enqueue_canopus_install(
    window: super::MainWindow,
    device_addr: String,
    resource_id: String,
    variant_id: Option<String>,
    source: CanopusSource,
    trial_file: Option<crate::market::TrialFile>,
    name: String,
    device_code: String,
    download_key: String,
    firmware_version: String,
    path: Option<String>,
    exact_firmwares: Vec<String>,
    plugin_id: Option<String>,
    package_kind: Option<String>,
    theme_id: Option<String>,
    data_b64: Option<String>,
    archive_sha256: Option<String>,
    approval_token: Option<String>,
) -> Result<CanopusQueued, String> {
    super::require_main(&window)?;
    let queue = QUEUE.get().ok_or("可信安装队列未初始化")?;
    let link = scheduler::xiaomi_link(&device_addr)?;
    let pack = match package_kind.as_deref() {
        None | Some("canopus_module") => false,
        Some("resource_pack") => true,
        _ => return Err("安装包类型不支持".into()),
    };
    let local = matches!(source, CanopusSource::Local);
    if pack {
        if plugin_id.as_deref().is_some_and(|id| !id.is_empty())
            || local != (data_b64.is_some() || path.is_some())
            || (local && theme_id.as_deref().is_none_or(str::is_empty))
        {
            return Err("请核对资源包来源和主题编号，资源包只支持直接导入".into());
        }
    } else if (!local && data_b64.is_some()) || theme_id.is_some() {
        return Err("请通过资源包入口导入".into());
    }
    if download_key.is_empty()
        || download_key.len() > 64
        || !download_key
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        || resource_id.is_empty()
    {
        return Err("Canopus 资源标识无效".into());
    }
    let target = ExactTarget {
        pack,
        device_code,
        firmware_version,
        exact_firmwares,
    };
    verify_target(&scheduler::firmware(&link.addr).await?, &target)?;
    device_transfer::verify_link(&link.addr, Some(&link))?;
    let plugin = plugin_id.unwrap_or_default();
    let generation = if plugin.is_empty() {
        None
    } else {
        super::lifecycle::check_plugin_allowed(&plugin)?;
        Some(
            super::lifecycle::queue_plugin_generation(&plugin)
                .await?
                .ok_or("关联插件尚未运行")?,
        )
    };
    let local_bytes = if local {
        if !plugin.is_empty() || trial_file.is_some() {
            return Err("本地文件不能关联插件或试用包".into());
        }
        let bytes = resources::local_resource(queue.app.clone(), data_b64, path.clone()).await?;
        if archive_sha256.as_deref() != Some(crate::paid::sha256_hex(&bytes).as_str()) {
            return Err("文件已变化，请重新选择并确认安装".into());
        }
        Some(Arc::new(bytes))
    } else {
        None
    };
    let online = if path.is_none() && !local {
        Some(OnlineCanopus {
            source,
            trial_file,
            resource_id,
            variant_id: variant_id
                .filter(|id| !id.is_empty())
                .ok_or("缺少安装版本信息，请刷新作品后重试")?,
        })
    } else {
        None
    };
    let task_id = queue.enqueue(Task {
        id: uuid::Uuid::new_v4().to_string(),
        plugin,
        addr: link.addr,
        name,
        kind: if pack { "res_pack" } else { "canopus" }.into(),
        path: path.map(PathBuf::from),
        watchface_id: None,
        package_name: None,
        auth: None,
        generation,
        approval_token: approval_token.filter(|_| !pack && generation.is_none()),
        firmware: Some(target),
        online,
        local_bytes,
        theme_id,
        receipt: OnceLock::new(),
    })?;
    Ok(CanopusQueued {
        task_id,
        message: if pack { "资源包已加入导入队列" } else { "Canopus 模块已加入安装队列" },
    })
}

fn current_firmware(info: &Value) -> Result<&str, String> {
    info["firmwareVersion"]
        .as_str()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "设备未返回固件版本".into())
}

fn verify_target(info: &Value, target: &ExactTarget) -> Result<(), String> {
    let code = crate::bridge::xiaomi_hardware_device_code(
        info["model"].as_str().unwrap_or_default(),
        info["productDevice"].as_str().unwrap_or_default(),
    );
    let kind = if target.pack { "资源包" } else { "模块" };
    if code != Some(target.device_code.as_str()) {
        return Err(format!("{kind}不支持当前机型"));
    }
    scheduler::exact_firmware(
        current_firmware(info)?,
        &target.firmware_version,
        &target.exact_firmwares,
    )
    .map_err(|_| format!("{kind}不支持当前系统版本"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replace_only_an_installed_original_watchface_id() {
        let installed = vec!["123456789".to_owned(), "AbCdEf123456".to_owned()];
        for id in &installed {
            assert_eq!(replacement_target(id, None, &installed).unwrap(), Some(id.as_str()));
            assert_eq!(replacement_target(id, Some(id), &installed).unwrap(), Some(id.as_str()));
        }
        assert_eq!(replacement_target("987654321", None, &installed).unwrap(), None);
        assert_eq!(replacement_target("123456789", Some("987654321"), &installed).unwrap(), None);
        assert!(replacement_target("123456789", Some("AbCdEf123456"), &installed).is_err());
        assert!(replacement_target("", Some("123456789"), &installed).is_err());
        assert!(replacement_target("120900000", None, &installed).is_err());
    }

    #[tokio::test]
    async fn wit_quickapp_queue_accepts_valid_rpk_packages_and_rejects_invalid_ones() {
        use std::io::Write;
        let directory = crate::plugin::store::tests::TestDirectory::new();
        let path = directory.0.join("sample.rpk");
        let write_rpk = |entry: &str, body: &[u8]| {
            let file = std::fs::File::create(&path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file(entry, zip::write::FileOptions::default()).unwrap();
            zip.write_all(body).unwrap();
            zip.finish().unwrap();
        };
        let package = |explicit, legacy| QueuePackage {
            authorization: WriteAuthorization::capture("test-plugin".into(), 1, "queue", json!({})),
            addr: "test-device".into(),
            name: "Demo app".into(),
            kind: "quickapp".into(),
            path: path.clone(),
            watchface_id: legacy,
            package_name: explicit,
        };
        let check_task = |task: Task, expected: &str| {
            let mut state = State::default();
            assert!(state.push(Arc::new(task), "test-device"));
            let task = state.take_next("test-device").unwrap();
            let args = xiaomi_install_args(&task, &task.addr)?;
            assert_eq!(args["addr"], "test-device");
            assert_eq!(args["path"], path.to_str().unwrap());
            assert_eq!(args["resType"], 64);
            assert_eq!(args["packageName"], expected);
            assert!(args["watchfaceId"].is_null());
            Ok(task.id.clone())
        };

        for entry in ["manifest.json", "prefix/MANIFEST.JSON"] {
            write_rpk(entry, b"\xEF\xBB\xBF{\"package\":\"com.demo.app\"}");
            enqueue_plugin_package(package(None, None), |task| check_task(task, "com.demo.app")).await.unwrap();
            enqueue_plugin_package(package(None, Some("org.legacy.app".into())), |task| check_task(task, "com.demo.app")).await.unwrap();
        }
        for body in [br#"{"package":"bad..id"}"#.as_slice(), br#"{}"#] {
            write_rpk("manifest.json", body);
            let result = enqueue_plugin_package(package(None, Some("org.legacy.app".into())), |_| {
                panic!("invalid manifest reached the queue")
            }).await;
            assert_eq!(result.unwrap_err(), "无法识别小米快应用，请重新下载安装包");
        }
        write_rpk("other.json", br#"{}"#);
        enqueue_plugin_package(package(None, Some("org.legacy.app".into())), |task| check_task(task, "org.legacy.app")).await.unwrap();
        enqueue_plugin_package(package(Some("org.explicit.app".into()), None), |task| check_task(task, "org.explicit.app")).await.unwrap();
        for invalid in [None, Some("1234".into()), Some("org..app".into())] {
            assert!(enqueue_plugin_package(package(None, invalid), |_| {
                panic!("missing or invalid package name reached the queue")
            }).await.is_err());
        }
    }

    #[tokio::test]
    async fn high_risk_plugin_channel_cannot_consume_main_approval() {
        let package = QueuePackage {
            authorization: WriteAuthorization::capture("test-plugin".into(), 1, "queue", json!({})),
            addr: "test-device".into(),
            name: "模块".into(),
            kind: "canopus".into(),
            path: "test.canopus".into(),
            watchface_id: None,
            package_name: None,
        };
        enqueue_plugin_package(package, |mut task| {
            assert!(task.main_approval().is_none());
            task.approval_token = Some("example".into());
            assert!(task.main_approval().is_none());
            task.plugin.clear();
            assert!(task.main_approval().is_none());
            task.auth = None;
            assert_eq!(task.main_approval(), Some("example"));
            task.approval_token = None;
            assert!(task.main_approval().is_none());
            Ok(task.id)
        }).await.unwrap();
    }

    fn make(id: &str, addr: &str) -> Arc<Task> {
        Arc::new(Task {
            id: id.into(),
            addr: addr.into(),
            plugin: "clock".into(),
            name: id.into(),
            kind: "watchface".into(),
            path: None,
            watchface_id: None,
            package_name: None,
            auth: None,
            generation: None,
            approval_token: None,
            firmware: None,
            online: None,
            local_bytes: None,
            theme_id: None,
            receipt: OnceLock::new(),
        })
    }

    #[test]
    fn queue_query_recovers_results_without_retaining_tasks() {
        let mut state = State::default();
        let task = make("module", "device");
        assert_eq!(state.query(&task.id).status, "unknown");
        state.push(Arc::clone(&task), "device");
        for (status, expected) in [
            (Status::Pending, "queued"), (Status::WaitingDevice, "queued"),
            (Status::Running, "running"), (Status::Installing, "running"),
        ] {
            state.records.get_mut(&task.id).unwrap().status = status;
            assert_eq!(state.query(&task.id).status, expected);
        }
        assert!(task.receipt.set(Receipt::Module {
            module_id: "timer".into(), reboot_required: true,
        }).is_ok());
        state.finish(&task, Status::Succeeded, None);
        assert!(state.records.is_empty());
        assert_eq!(Arc::strong_count(&task), 1);
        assert_eq!(json!(state.query(&task.id)), json!({
            "taskId":"module", "status":"succeeded", "moduleId":"timer", "rebootRequired":true
        }));
        let failed = make("failure", "device");
        state.finish(&failed, Status::Failed, Some("失败".into()));
        assert_eq!(json!(state.query(&failed.id)), json!({
            "taskId":"failure", "status":"failed", "error":"失败"
        }));
        for i in 0..MAX_RESULTS - 1 {
            state.finish(&make(&i.to_string(), "device"), Status::Canceled, None);
        }
        assert_eq!(state.query("0").status, "canceled");
        assert_eq!(state.query("module").status, "unknown");
        assert_eq!(state.query("failure").status, "failed");
        let pack = make("pack", "device");
        assert!(pack.receipt.set(Receipt::Pack { theme_id: "blue".into() }).is_ok());
        state.finish(&pack, Status::Succeeded, None);
        assert_eq!(json!(state.query(&pack.id)), json!({
            "taskId":"pack", "status":"succeeded", "themeId":"blue"
        }));
    }

    #[test]
    fn multiple_tasks_share_one_fifo_worker() {
        let mut state = State::default();
        let addr = "AB:CD:01:23:45:67";
        assert!(state.push(make("first", addr), addr));
        assert!(!state.push(make("second", addr), addr));
        assert!(!state.push(make("third", addr), addr));
        let first = state.take_next(addr).unwrap();
        assert_eq!(first.id, "first");
        state.records.get_mut(&first.id).unwrap().status = Status::WaitingDevice;
        assert_eq!(state.records["third"].status, Status::Pending);
        state.records.remove("second");
        assert_eq!(state.take_next(addr).unwrap().id, "third");
        assert!(state.take_next(addr).is_none());
        assert!(state.push(make("fourth", addr), addr));
    }

    #[test]
    fn queue_transitions_report_waiting_reconnect_install_and_terminal_result() {
        let states = [
            Status::Pending,
            Status::WaitingDevice,
            Status::Running,
            Status::Installing,
            Status::Succeeded,
        ];
        assert!(states.windows(2).all(|state| state[0].allows(state[1])));
        assert!(Status::Installing.allows(Status::Failed));
        assert!(!Status::Installing.allows(Status::Canceled));
        assert!(!Status::Succeeded.allows(Status::Pending));
        let event = TaskEvent {
            task_id: "task-1".into(),
            plugin: "clock".into(),
            status: Status::WaitingDevice,
            detail: "一号任务".into(),
            error: None,
            progress: None,
            receipt: None,
        };
        let message: Value = serde_json::from_str(&queue_task_message(&event)).unwrap();
        assert_eq!(message["eventName"], "queue.task");
        assert_eq!(message["host"], true);
        let payload: Value = serde_json::from_str(message["payload"].as_str().unwrap()).unwrap();
        assert_eq!(payload["taskId"], "task-1");
        assert_eq!(payload["status"], "waiting_device");

        let value = serde_json::to_value(event).unwrap();
        assert_eq!(value["taskId"], "task-1");
        assert_eq!(value["plugin"], "clock");
        assert_eq!(value["status"], "waiting_device");
    }

    #[test]
    fn module_and_pack_receipts_are_distinct_and_use_host_field_names() {
        let mut event = TaskEvent {
            task_id: "id".into(), plugin: String::new(), status: Status::Succeeded,
            detail: String::new(), error: None, progress: None,
            receipt: Some(Receipt::Module { module_id: "player".into(), reboot_required: true }),
        };
        let module = json!(event);
        assert_eq!(module["moduleId"], "player");
        assert_eq!(module["rebootRequired"], true);
        assert!(module.get("themeId").is_none());
        event.receipt = Some(Receipt::Pack { theme_id: "theme".into() });
        let pack = json!(event);
        assert_eq!(pack["themeId"], "theme");
        assert!(pack.get("moduleId").is_none());
        assert!(pack.get("rebootRequired").is_none());
    }

    #[test]
    fn one_plugins_pending_task_can_be_canceled_independently() {
        let task = Arc::new(Task {
            id: "first".into(),
            plugin: "clock".into(),
            addr: "AB:CD:01:23:45:67".into(),
            name: "first".into(),
            kind: "watchface".into(),
            path: None,
            watchface_id: None,
        package_name: None,
            auth: None,
            generation: None,
            approval_token: None,
            firmware: None,
            online: None,
            local_bytes: None,
            theme_id: None,
            receipt: OnceLock::new(),
        });
        let mut record = Record {
            task,
            status: Status::Pending,
            last_progress: None,
        };
        assert!(record.can_cancel(Some("clock")));
        assert!(!record.can_cancel(Some("weather")));
        record.status = Status::WaitingDevice;
        assert!(!record.can_cancel(Some("clock")));
        assert!(record.can_cancel(None));
        record.status = Status::Running;
        assert!(!record.can_cancel(None));
    }

    #[test]
    fn canopus_requires_exact_hardware_and_firmware() {
        let info = json!({ "model": "miwear.watch.p67cn", "firmwareVersion": "3.2.1", "productDevice": "p67" });
        let mut target = ExactTarget {
            pack: false,
            device_code: "xmb10p".into(),
            firmware_version: "3.2.1".into(),
            exact_firmwares: vec!["3.2.1".into()],
        };
        assert!(verify_target(&info, &target).is_ok());
        target.exact_firmwares = vec!["3.2.10".into()];
        assert!(verify_target(&info, &target).is_err());
        target.pack = true;
        assert_eq!(verify_target(&info, &target).unwrap_err(), "资源包不支持当前系统版本");
        target.exact_firmwares = vec!["3.2.1".into()];
        target.device_code = "xmb10".into();
        assert_eq!(verify_target(&info, &target).unwrap_err(), "资源包不支持当前机型");
    }

    #[test]
    fn quickapp_package_name_rejects_corrupt_zip_and_scans_past_500_entries() {
        use std::io::Write;

        let dir = std::env::temp_dir().join(format!(
            "panfang-rpk-lookup-{}",
            std::process::id()
        ));
        let _ = std::fs::create_dir_all(&dir);

        // 1) 损坏的非 ZIP 文件：即使传了合法 legacy watchface_id 也必须直接拒绝，绝不回退
        let corrupt = dir.join("corrupt.rpk");
        std::fs::write(&corrupt, b"not-a-valid-zip-archive").unwrap();
        assert!(
            quickapp_package_name(&corrupt, None, Some("com.demo.fallback".into())).is_err(),
            "corrupt rpk must not fall back to legacy watchface_id"
        );

        // 2) 超过 500 个前置条目 + 末尾合法 manifest.json：必须提取出真实包名而非回退 legacy
        let big = dir.join("many-entries.rpk");
        {
            let file = std::fs::File::create(&big).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let opts = zip::write::FileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            for i in 0..520 {
                zip.start_file(format!("assets/file_{i:04}.txt"), opts).unwrap();
                zip.write_all(b"x").unwrap();
            }
            zip.start_file("sub/MANIFEST.JSON", opts).unwrap();
            zip.write_all(b"\xef\xbb\xbf{\"package\":\"com.demo.real520\"}").unwrap();
            zip.finish().unwrap();
        }
        assert_eq!(
            quickapp_package_name(&big, None, Some("com.demo.wrong".into())).unwrap(),
            "com.demo.real520"
        );

        // 3) 完好 ZIP 但确实不含 manifest.json：才允许合法 reverse-DNS watchface_id 回退
        let no_manifest = dir.join("no-manifest.rpk");
        {
            let file = std::fs::File::create(&no_manifest).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let opts = zip::write::FileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            zip.start_file("app.bin", opts).unwrap();
            zip.write_all(b"payload").unwrap();
            zip.finish().unwrap();
        }
        assert_eq!(
            quickapp_package_name(&no_manifest, None, Some("com.demo.fallback".into())).unwrap(),
            "com.demo.fallback"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}

async fn download_canopus(
    app: &AppHandle,
    task: &Task,
    online: &OnlineCanopus,
    info: &Value,
    runtime: Option<&corelib::device::canopus::CanopusDeviceInfo>,
) -> Result<(Vec<u8>, Option<crate::market::MarketInstall>), String> {
    let state = app.state::<crate::bridge::AppState>();
    let target = task.firmware.as_ref().ok_or("Canopus 缺少目标固件")?;
    let target = crate::bridge::FirmwareTarget {
        model: info["model"].as_str().unwrap_or_default().to_owned(),
        product_device: info["productDevice"]
            .as_str()
            .unwrap_or_default()
            .to_owned(),
        device_code: target.device_code.clone(),
        firmware_version: target.firmware_version.clone(),
    };
    let (bytes, record) = match online.source {
        CanopusSource::Free => {
            let bytes = crate::market::download_canopus(&state, &online.variant_id, &target, runtime).await?;
            let rec = crate::market::MarketInstall {
                channel: "free".into(), product_id: online.resource_id.clone(), variant_id: online.variant_id.clone(),
                file_id: online.variant_id.clone(), sha: crate::paid::sha256_hex(&bytes), ..Default::default()
            };
            (bytes, rec)
        }
        CanopusSource::Paid => crate::paid::download_canopus(
            &state, &online.resource_id, &online.variant_id, &target, info,
            if task.kind == "res_pack" { "resource_pack" } else { "canopus_module" },
        ).await?,
        CanopusSource::Trial => {
            let expected = if task.kind == "res_pack" { "resource_pack" } else { "canopus_module" };
            let file = online.trial_file.as_ref().filter(|f| f.package_kind == expected)
                .ok_or("缺少匹配的试用包")?;
            let bytes = crate::market::download_trial(&state, &online.variant_id, file, Some(&target.model),
                None, &target.device_code, Some(&target), |_, _| {}).await?;
            (bytes, file.record(&online.resource_id, &online.variant_id))
        }
        // 二期尚无内测下载协议，不能回落至其他授权通道。
        CanopusSource::Beta => return Err("内测下载暂未开放".into()),
        CanopusSource::Local => return Err("本地文件不能通过下载渠道安装".into()),
    };
    Ok((bytes, Some(record)))
}
