//! 仅供主窗口读写小米设备。所有写入与原安装队列串行，先确认设备和连接代次。
use super::{MainWindow, require_main, transfer_scheduler as scheduler};
use crate::paid::RuntimeMinRequirement;
use crate::resource_pack::{self, PackMeta};
use base64::Engine;
use corelib::device::{
    canopus::{self, CanopusDeviceInfo, CanopusDeviceModule, CanopusResult},
    res_pack::{self, InstalledResourcePack},
};
use frontbridge::runtime::AppHandle;
use pluginsystem::device_transfer::{self, DeviceLink, TransferLease};
use serde_json::{Value, json};
use std::{io::Read, path::PathBuf, sync::Arc};

pub(super) async fn local_resource(
    app: AppHandle,
    data_b64: Option<String>,
    path: Option<String>,
) -> Result<Vec<u8>, String> {
    tokio::task::spawn_blocking(move || {
        let bytes = match (data_b64, path) {
            (Some(data), None) if data.len() <= resource_pack::MAX_ARCHIVE.div_ceil(3) * 4 => {
                base64::engine::general_purpose::STANDARD
                    .decode(data)
                    .map_err(|_| "文件数据不完整")?
            }
            (None, Some(path)) => {
                #[cfg(target_os = "android")]
                let input = {
                    use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
                    let source = FilePath::Url(super::external_files::android_content_uri(&path)?);
                    let mut options = OpenOptions::new();
                    options.read(true);
                    app.fs()
                        .open(source, options)
                        .map_err(|_| "无法读取，请重新选择文件")?
                };
                #[cfg(not(target_os = "android"))]
                let input = {
                    let _ = app;
                    let path = PathBuf::from(path);
                    if !path.is_absolute()
                        || !path.extension().is_some_and(|s| {
                            s.eq_ignore_ascii_case("crpack") || s.eq_ignore_ascii_case("canopus")
                        })
                        || !std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file())
                    {
                        return Err("请选择本地资源文件".into());
                    }
                    std::fs::File::open(path).map_err(|_| "无法读取，请重新选择文件")?
                };
                let mut bytes = Vec::new();
                input
                    .take(resource_pack::MAX_ARCHIVE as u64 + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| "未能完整读取文件")?;
                bytes
            }
            (Some(_), None) => return Err("文件不能超过 35 MiB".into()),
            _ => return Err("请一次选择一个文件".into()),
        };
        if bytes.is_empty() {
            return Err("文件为空".into());
        }
        if bytes.len() > resource_pack::MAX_ARCHIVE {
            return Err("文件不能超过 35 MiB".into());
        }
        Ok(bytes)
    })
    .await
    .map_err(|_| "文件读取中断")?
}

#[tauri::command]
pub async fn inspect_resource_pack(
    window: MainWindow,
    app: AppHandle,
    data_b64: Option<String>,
    path: Option<String>,
) -> Result<Value, String> {
    require_main(&window)?;
    let bytes = local_resource(app, data_b64, path).await?;
    tokio::task::spawn_blocking(move || {
        let mut value = json!(resource_pack::inspect(&bytes)?);
        value["archiveSha256"] = json!(crate::paid::sha256_hex(&bytes));
        Ok(value)
    })
    .await
    .map_err(|_| "资源包检查中断")?
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleMeta {
    pub module_id: String,
    pub name: String,
    pub version: String,
    pub version_code: Option<u64>,
    pub targets: Vec<String>,
    pub archive_sha256: String,
}

const INVALID_MODULE: &str = "模块文件损坏或格式无效，请重新下载";

// 预览只读清单，不解包。正式写入由 corelib 以手环上报的精确 target 校验全部产物。
fn module_manifest(bytes: &[u8]) -> Result<Value, String> {
    if bytes.is_empty() {
        return Err("模块文件为空".into());
    }
    if bytes.len() > resource_pack::MAX_ARCHIVE {
        return Err("模块文件不能超过 35 MiB".into());
    }
    if bytes.get(257..262) != Some(b"ustar") {
        return Err(INVALID_MODULE.into());
    }
    let mut archive = tar::Archive::new(bytes);
    let mut paths = std::collections::HashSet::new();
    let mut manifest = None;
    for entry in archive.entries().map_err(|_| INVALID_MODULE)? {
        let entry = entry.map_err(|_| INVALID_MODULE)?;
        let raw = entry.path_bytes();
        let path = std::str::from_utf8(&raw).map_err(|_| "模块文件路径非法")?;
        if path.contains(['\\', ':']) || path.chars().any(char::is_control)
            || path.split('/').any(|part| matches!(part, "" | "." | ".."))
            || entry.header().entry_type() != tar::EntryType::Regular
        {
            return Err("模块文件路径非法或越界，或包含特殊文件".into());
        }
        if !paths.insert(path.to_owned()) {
            return Err("模块文件路径重复".into());
        }
        if path != "manifest.json" {
            continue;
        }
        if entry.size() > 1024 * 1024 {
            return Err("模块清单不能超过 1 MiB".into());
        }
        manifest = Some(serde_json::from_reader::<_, Value>(entry)
            .map_err(|_| "模块清单格式错误")?);
    }
    manifest.ok_or_else(|| "模块缺少清单文件".into())
}

fn module_version_code(manifest: &Value) -> Option<u64> {
    manifest["version_code"].as_u64().or_else(|| manifest["versionCode"].as_u64())
}

pub(crate) fn inspect_module_bytes(bytes: &[u8]) -> Result<ModuleMeta, String> {
    let manifest = module_manifest(bytes)?;
    // 仍由原有解析器检查清单版本和完整结构，不因细分提示而放宽准入。
    if !canopus::package::is_canopus_archive(bytes) {
        return Err("模块清单格式错误或模块文件损坏".into());
    }
    let id = manifest["module_id"]
        .as_str()
        .filter(|s| canopus::is_valid_module_id(s))
        .ok_or("模块编号无效")?;
    let label =
        |s: &&str| !s.trim().is_empty() && s.len() <= 128 && !s.chars().any(char::is_control);
    let name = manifest["name"].as_str().filter(label).unwrap_or(id);
    let version_code = module_version_code(&manifest);
    let version = manifest["version"]
        .as_str()
        .filter(label)
        .map(str::to_owned)
        .or_else(|| version_code.map(|n| n.to_string()))
        .unwrap_or_default();
    let targets = manifest["artifacts"]
        .as_array()
        .ok_or("缺少适配信息")?
        .iter()
        .map(|art| {
            art["target_id"]
                .as_str()
                .filter(label)
                .map(str::to_owned)
                .ok_or("缺少精确固件信息")
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(ModuleMeta {
        module_id: id.into(),
        name: name.into(),
        version,
        version_code,
        targets,
        archive_sha256: crate::paid::sha256_hex(bytes),
    })
}

#[tauri::command]
pub async fn inspect_canopus_module(
    window: MainWindow,
    app: AppHandle,
    data_b64: Option<String>,
    path: Option<String>,
) -> Result<ModuleMeta, String> {
    require_main(&window)?;
    let bytes = local_resource(app, data_b64, path).await?;
    tokio::task::spawn_blocking(move || inspect_module_bytes(&bytes))
        .await
        .map_err(|_| "模块检查中断")?
}

async fn session(addr: &str) -> Result<(DeviceLink, TransferLease), String> {
    let link = scheduler::xiaomi_link(addr)?;
    let lease = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        device_transfer::acquire(&link.addr, Some(&link)),
    )
    .await
    .map_err(|_| "设备正在传输，请稍后重试")??;
    Ok((link, lease))
}

// Canopus ABI 2 的 canopus_runtime.h 定义。未知、待重启和错误状态不折算成“已停用”。
fn activity(state: u32) -> (Option<bool>, Option<bool>) {
    match state {
        3 | 4 => (Some(false), Some(false)),
        5..=8 => (Some(true), Some(false)),
        9 | 13 => (Some(true), Some(true)),
        _ => (None, None),
    }
}

async fn device(addr: &str) -> Result<CanopusDeviceInfo, String> {
    canopus::get_device_info(addr)
        .await
        .map_err(|_| "暂时无法确认 Canopus 状态，请在手环激活表盘点 Run 后重试".into())
}

fn is_probe_timeout(error: &str) -> bool {
    let lower = error.to_ascii_lowercase();
    ["timed out", "timeout", "no response", "response not received"]
        .iter()
        .any(|message| lower.contains(message))
}

async fn modules(addr: &str) -> Result<Vec<CanopusDeviceModule>, String> {
    let list = canopus::list_device_modules(addr)
        .await
        .map_err(|_| "手环未返回完整的模块清单，请重新检测")?;
    validate_id_list(list.iter().map(|item| item.module_id.as_str()))?;
    Ok(list)
}

fn validate_id_list<'a>(ids: impl Iterator<Item = &'a str>) -> Result<(), String> {
    let mut seen = std::collections::HashSet::new();
    for id in ids {
        if id.is_empty() || id.trim() != id || !seen.insert(id) {
            return Err("设备清单编号有误，请重新检测".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn quickapp_launch(
    window: MainWindow,
    device_addr: String,
    package_name: String,
) -> Result<(), String> {
    use corelib::device::xiaomi::components::resource::ResourceComponent;

    require_main(&window)?;
    if !device_transfer::valid_quickapp_package_name(&package_name) {
        return Err("快应用包名无效，请刷新列表".into());
    }
    let (link, _lease) = session(&device_addr).await.map_err(|e| {
        if e == scheduler::UNSUPPORTED_VENDOR {
            "vivo 设备暂不支持从手机打开快应用".to_owned()
        } else {
            e
        }
    })?;
    let addr = link.addr.clone();
    let package = package_name.clone();
    let cached = corelib::ecs::with_rt_mut(move |rt| {
        rt.component_ref::<ResourceComponent>(&addr)
            .is_some_and(|c| c.quick_apps.iter().any(|app| app.package_name == package))
    }).await;
    if !cached {
        device_transfer::verify_link(&link.addr, Some(&link))?;
        let installed = crate::bridge::installed_quickapp_packages(&link.addr)
            .await.map_err(|_| "无法读取快应用，请检查连接后重试")?;
        if !installed.contains(&package_name) {
            return Err("此应用已不在手表上，请刷新列表".into());
        }
    }
    device_transfer::verify_link(&link.addr, Some(&link))?;
    corelib::device::thirdparty_app::launch(link.addr.clone(), package_name, String::new())
        .await.map_err(|_| "打开失败，请检查手表连接后重试")?;
    device_transfer::verify_link(&link.addr, Some(&link))
}

fn safe_runtime(info: &CanopusDeviceInfo) -> Value {
    let mut response = json!(info);
    response["modules"] = json!([]);
    response["modulesSkipped"] = json!(true);
    response
}

#[tauri::command]
pub async fn resource_runtime(
    window: MainWindow,
    state: tauri::State<'_, crate::bridge::AppState>,
    device_addr: String,
) -> Result<Value, String> {
    require_main(&window)?;
    let (link, _lease) = session(&device_addr).await?;
    let info = match canopus::get_device_info(&link.addr).await {
        Ok(info) => info,
        Err(error) if is_probe_timeout(&error) => {
            device_transfer::verify_link(&link.addr, Some(&link))?;
            return Ok(json!({ "absent": true }));
        }
        Err(_) => return Err("无法读取 Canopus 状态，请检查手环连接后重试".into()),
    };
    if info.safe_mode {
        device_transfer::verify_link(&link.addr, Some(&link))?;
        return Ok(safe_runtime(&info));
    }
    let list = modules(&link.addr).await?;
    device_transfer::verify_link(&link.addr, Some(&link))?;
    if list.len() != info.module_count as usize {
        return Err("模块清单已变化，请重新检测".into());
    }
    if info.error_code == 0 {
        crate::market::reconcile_runtime(
            &state,
            &link.addr,
            crate::market::RuntimeKind::Module,
            list.iter().map(|m| m.module_id.as_str()).collect(),
        );
    }
    let modules: Vec<_> = list
        .into_iter()
        .map(|m| {
            let (enabled, active) = activity(m.state);
            let mut row = json!(m);
            row["enabled"] = json!(enabled);
            row["active"] = json!(active);
            row
        })
        .collect();
    let mut response = json!(info);
    response["modules"] = Value::Array(modules);
    Ok(response)
}

const UNSUPPORTED_ACTION: &str = "当前管理器不支持或不允许此操作";
const UNCERTAIN_ACTION: &str = "结果待确认，请重连后重新检测";

fn boot_unsupported(error: &str) -> bool {
    error.contains("does not support boot persistence")
        || error == "Rejected"
        || error.ends_with("query returned Rejected")
}

fn repair_result(result: CanopusResult) -> Result<Value, String> {
    use CanopusResult::*;
    let status = match result {
        Completed => "completed",
        RebootRequired => "reboot_required",
        Accepted | Queued | Running => "pending",
        Rejected | Disallowed => return Err(UNSUPPORTED_ACTION.into()),
        Failed => return Err("手环操作失败，请重新检测".into()),
    };
    Ok(json!({ "status": status, "rebootRequired": result == RebootRequired }))
}

fn finish_repair(
    link: &DeviceLink,
    response: Result<canopus::Cpc2Response, String>,
) -> Result<Value, String> {
    device_transfer::verify_link(&link.addr, Some(link)).map_err(|_| UNCERTAIN_ACTION)?;
    let response = response.map_err(|error| {
        if boot_unsupported(&error) { UNSUPPORTED_ACTION } else { UNCERTAIN_ACTION }
    })?;
    repair_result(response.result)
}

async fn check_mode(link: &DeviceLink, safe: bool) -> Result<(), String> {
    let info = device(&link.addr).await.map_err(|_| UNCERTAIN_ACTION)?;
    device_transfer::verify_link(&link.addr, Some(link)).map_err(|_| UNCERTAIN_ACTION)?;
    if info.safe_mode != safe {
        return Err("手环运行模式已变化，请重新检测".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn resource_canopus_repair(
    window: MainWindow,
    device_addr: String,
    action: String,
    confirmed: bool,
) -> Result<Value, String> {
    use canopus::SafeModeExit;
    require_main(&window)?;
    if !confirmed {
        return Err("请先确认修复操作".into());
    }
    let exit = match action.as_str() {
        "scan" => None,
        "safe_keep" => Some(SafeModeExit::Keep),
        "safe_disable_all" => Some(SafeModeExit::DisableAll),
        "safe_rollback_all" => Some(SafeModeExit::RollbackAll),
        _ => return Err("不支持此修复操作".into()),
    };
    let (link, _lease) = session(&device_addr).await?;
    let _busy = crate::conn::busy_guard();
    check_mode(&link, exit.is_some()).await?;
    let response = match exit {
        Some(mode) => canopus::exit_safe_mode(&link.addr, mode).await,
        None => canopus::trigger_scan(&link.addr).await,
    };
    finish_repair(&link, response)
}

#[tauri::command]
pub async fn resource_boot_persistence(
    window: MainWindow,
    device_addr: String,
) -> Result<canopus::BootPersistence, String> {
    require_main(&window)?;
    let (link, _lease) = session(&device_addr).await?;
    let result = canopus::query_boot_persistence(&link.addr).await;
    device_transfer::verify_link(&link.addr, Some(&link))?;
    match result {
        Err(e) if boot_unsupported(&e) => Ok(canopus::BootPersistence {
            supported: false,
            pinned: false,
        }),
        other => other,
    }
}

#[tauri::command]
pub async fn resource_set_boot_persistence(
    window: MainWindow,
    device_addr: String,
    pinned: bool,
    confirmed: bool,
) -> Result<Value, String> {
    require_main(&window)?;
    if !confirmed {
        return Err("请先确认开机设置".into());
    }
    let (link, _lease) = session(&device_addr).await?;
    let _busy = crate::conn::busy_guard();
    check_mode(&link, false).await?;
    let response = canopus::set_boot_persistence(&link.addr, pinned).await;
    finish_repair(&link, response)
}

#[tauri::command]
pub async fn resource_packs(
    window: MainWindow,
    state: tauri::State<'_, crate::bridge::AppState>,
    device_addr: String,
) -> Result<Vec<InstalledResourcePack>, String> {
    require_main(&window)?;
    let (link, _lease) = session(&device_addr).await?;
    let list = list_packs(&link.addr).await?;
    device_transfer::verify_link(&link.addr, Some(&link))?;
    crate::market::reconcile_runtime(
        &state,
        &link.addr,
        crate::market::RuntimeKind::Theme,
        list.iter().map(|p| p.theme_id.as_str()).collect(),
    );
    Ok(list)
}

async fn list_packs(addr: &str) -> Result<Vec<InstalledResourcePack>, String> {
    let list = res_pack::list_installed(addr.to_owned())
        .await
        .map_err(|_| "无法读取资源包，请在手环确认 Corona 已运行且支持原生导入后重试")?;
    validate_id_list(list.iter().map(|item| item.theme_id.as_str()))?;
    Ok(list)
}

fn allowed(state: u32, action: &str) -> bool {
    matches!(
        (state, action),
        (3 | 4, "enable")
            | (5 | 8, "activate")
            | (5 | 8 | 9 | 13, "disable")
            | (3 | 4 | 5 | 8 | 9 | 13, "remove")
    )
}

#[tauri::command]
pub async fn resource_module_action(
    window: MainWindow,
    device_addr: String,
    module_id: String,
    action: String,
    confirmed: bool,
    expected_version: Option<u32>,
    expected_state: Option<u32>,
) -> Result<Value, String> {
    require_main(&window)?;
    if !confirmed || !canopus::is_valid_module_id(&module_id) {
        return Err("请先核对要操作的模块".into());
    }
    let (link, _lease) = session(&device_addr).await?;
    let addr = &link.addr;
    let _busy = crate::conn::busy_guard();
    let info = device(addr).await?;
    if info.safe_mode || info.error_code != 0 {
        return Err("Canopus 状态异常，请先在手环确认运行状态".into());
    }
    let list = modules(addr).await?;
    if list.len() != info.module_count as usize {
        return Err("模块清单已变化，请重新检测后操作".into());
    }
    let module = list
        .iter()
        .find(|m| m.module_id == module_id)
        .ok_or("此模块已不在设备上，请刷新")?;
    if expected_version.is_some_and(|v| module.version != v)
        || expected_state.is_some_and(|s| module.state != s)
    {
        return Err("模块版本或状态已变化，请刷新后再确认操作".into());
    }
    if !allowed(module.state, &action) {
        return Err("模块状态已变化，请刷新后再操作".into());
    }
    device_transfer::verify_link(addr, Some(&link))?;
    let response = match action.as_str() {
        "enable" => canopus::set_module_enabled(addr, &module_id, true).await,
        "activate" => canopus::activate_module_cpc2(addr, &module_id).await,
        "disable" => canopus::set_module_enabled(addr, &module_id, false).await,
        "remove" => canopus::remove_module_cpc2(addr, &module_id).await,
        _ => return Err("不支持此模块操作".into()),
    }
    .map_err(|_| "暂时无法确认操作结果，请在手环查看模块状态后刷新")?;
    device_transfer::verify_link(addr, Some(&link))?;
    match response.result {
        CanopusResult::Completed => Ok(json!({"rebootRequired":false})),
        CanopusResult::RebootRequired => Ok(json!({"rebootRequired":true})),
        _ => Err("手环未确认操作完成，请在 Canopus 管理器中查看".into()),
    }
}

// 先查底座和真实引擎，再申请付费/试用下载。没有应答不能认定为未安装。
pub(super) async fn ready(addr: &str, pack: bool) -> Result<(String, CanopusDeviceInfo), String> {
    crate::bridge::check_native_battery_ready(addr).await?;
    let info = device(addr).await?;
    if info.safe_mode || info.error_code != 0 {
        return Err("Canopus 状态异常，请先在手环确认运行状态".into());
    }
    let target = info
        .target_id
        .clone()
        .filter(|id| !id.is_empty())
        .ok_or("当前 Canopus 未返回精确机型与固件，请检查底座版本")?;
    if pack {
        active_engine_version(addr, &info).await?;
        list_packs(addr).await?;
    }
    Ok((target, info))
}

async fn active_engine_version(addr: &str, info: &CanopusDeviceInfo) -> Result<u32, String> {
    let list = modules(addr).await?;
    if list.len() != info.module_count as usize {
        return Err("模块清单已变化，请重新检测后安装".into());
    }
    let engine = list.iter().find(|m| m.module_id == res_pack::CORONA_MODULE_ID)
        .ok_or("请先在手环安装 Corona 主题引擎")?;
    if engine.activation_error != 0 || activity(engine.state).1 != Some(true) {
        return Err("请先在手环启用并激活 Corona，按提示重启后重试".into());
    }
    Ok(engine.version)
}

impl RuntimeMinRequirement {
    pub(super) fn require_module_revision(self) -> Result<u32, String> {
        self.canopus_framework_revision.filter(|&min| min > 0)
            .ok_or_else(|| "无法核实本次模块的最低框架版本，请重新确认安装".into())
    }

    pub(super) fn check_manager(self, revision: u32) -> Result<(), String> {
        if self.canopus_framework_revision.is_some_and(|min| revision < min) {
            return Err("当前扩展管理器版本过低，请更新后再安装".into());
        }
        Ok(())
    }

    pub(super) fn check_engine(self, version: u32) -> Result<(), String> {
        if self.corona_version.is_some_and(|min| version < min) {
            return Err("当前主题引擎版本过低，请更新后再安装".into());
        }
        Ok(())
    }
}

// 在下载、解析及用户确认之后重新读取。官方 Corona 仍须与下载时的管理器精确匹配。
pub(super) async fn recheck_manager(
    addr: &str, expected: Option<&CanopusDeviceInfo>, minimum: RuntimeMinRequirement,
) -> Result<(), String> {
    recheck_manager_with(expected, minimum, device(addr)).await
}

pub(super) async fn recheck_manager_with(
    expected: Option<&CanopusDeviceInfo>, minimum: RuntimeMinRequirement,
    probe: impl std::future::Future<Output = Result<CanopusDeviceInfo, String>>,
) -> Result<(), String> {
    let current = probe.await?;
    if current.safe_mode || current.error_code != 0 || expected.is_some_and(|info|
        current.framework_revision != info.framework_revision || current.target_id != info.target_id)
    {
        return Err("Canopus 运行状态已变化，请重新检测后安装".into());
    }
    minimum.check_manager(current.framework_revision)
}

pub(super) async fn pack_versions(addr: &str) -> Result<(u32, u32), String> {
    let current = device(addr).await?;
    if current.safe_mode || current.error_code != 0 {
        return Err("扩展管理器状态异常，请在手环上检查后重试".into());
    }
    Ok((current.framework_revision, active_engine_version(addr, &current).await?))
}

fn check_pack(meta: &PackMeta, expected: Option<&str>, target: &str) -> Result<(), String> {
    if expected.is_some_and(|id| id != meta.theme_id) {
        return Err("主题编号与所选资源包不一致，请刷新作品后重试".into());
    }
    if !meta.targets.is_empty() && !meta.targets.iter().any(|t| t == target) {
        return Err("资源包不支持当前机型或系统版本".into());
    }
    Ok(())
}

pub(super) fn module_install_error(error: String) -> String {
    let lower = error.to_ascii_lowercase();
    let reason = if error.starts_with("Canopus package has no artifact for exact target")
        || error.starts_with("Canopus native install unsupported: supervisor has no exact target_id")
        || error.starts_with("Canopus device did not report an exact target_id")
        || error.starts_with("Unsupported Canopus package ABI")
    {
        "模块不支持当前机型或系统版本"
    } else if error.starts_with("Duplicate Canopus") {
        "模块清单或文件路径重复"
    } else if error.starts_with("Invalid Canopus archive path") || error.contains("resource name in path")
        || error.contains("not under resources/") {
        "模块文件路径非法或越界"
    } else if error.starts_with("Canopus package is missing") || error.ends_with("has no install receipt") {
        "模块缺少安装文件或素材"
    } else if error.starts_with("Canopus resource is too large") {
        "模块内单个素材不能超过 4 MiB"
    } else if error.starts_with("Canopus artifact must be an ELF") {
        "模块内的程序文件格式无效或超过 4 MiB，请重新下载"
    } else if error.starts_with("Canopus package declares too many resources") {
        "模块内的素材不能超过 256 个"
    } else if [
        "Invalid Canopus tar", "Invalid Canopus manifest", "Invalid Canopus package",
        "Invalid Canopus SHA-256", "Invalid Canopus identity", "Invalid Canopus resource",
        "Cannot read ", "Canopus archive ", "Canopus package ",
        "Canopus SHA-256", "Canopus receipt ", "Canopus resource ", "Canopus resources ",
        "Unknown Canopus package lifecycle", "Unterminated Canopus identity", "Canopus identity ",
    ].iter().any(|prefix| error.starts_with(prefix)) {
        INVALID_MODULE
    } else if ["timed out", "timeout", "no response", "response not received", "response channel closed"]
        .iter().any(|s| lower.contains(s))
    {
        "手环没有及时回复，请先在设备页查看模块是否已经安装"
    } else if error.starts_with("Canopus install returned ")
        || error.starts_with("Canopus command ") && error.contains(" returned ")
        || error.starts_with("Device query returned ")
    {
        "手环未接受安装，请在设备页检查模块状态后重试"
    } else if !error.contains(['/', '\\', '\n', '\r']) && error.chars().any(|c| ('一'..='龥').contains(&c)) {
        return error;
    } else {
        "模块安装未完成，请检查设备连接和模块状态"
    };
    reason.into()
}

fn check_active_module(manifest: &Value, list: &[CanopusDeviceModule]) -> Result<(), String> {
    if let Some(installed) = list.iter().find(|m| {
        manifest["module_id"].as_str() == Some(m.module_id.as_str()) && activity(m.state).1 == Some(true)
    }) {
        if module_version_code(manifest) == Some(u64::from(installed.version)) {
            return Err("该模块已安装并正在运行，无需重复安装".into());
        }
        return Err("该模块正在运行，请先在设备页停用并重启手环后再更新".into());
    }
    Ok(())
}

pub(super) async fn check_module_install(
    addr: &str,
    bytes: Arc<Vec<u8>>,
    target: String,
) -> Result<(), String> {
    if bytes.len() > resource_pack::MAX_ARCHIVE {
        return Err("模块文件不能超过 35 MiB".into());
    }
    // 只按本次确认的运行态拦截。无法读取完整列表时，仍由手环裁决。
    if let Ok(list) = modules(addr).await {
        if list.iter().any(|m| activity(m.state).1 == Some(true)) {
            let data = Arc::clone(&bytes);
            tokio::task::spawn_blocking(move || check_active_module(&module_manifest(&data)?, &list))
                .await.map_err(|_| "模块检查中断")??;
        }
    }
    // 多机型归档只传当前固件的产物与素材。按整包长度估算会误拦小容量手环。
    let Some(free) = crate::bridge::device_free_bytes(addr).await else {
        return Ok(());
    };
    if free >= bytes.len() as u64 {
        return Ok(());
    }
    let needed = tokio::task::spawn_blocking(move || {
        let package = canopus::package::prepare_install(&bytes, &target).map_err(module_install_error)?;
        Ok::<usize, String>(
            package.artifact.len()
                + package.receipt.len()
                + package
                    .resources
                    .iter()
                    .map(|r| r.data.len())
                    .sum::<usize>(),
        )
    })
    .await
    .map_err(|_| "模块空间检查中断")??;
    if free < needed as u64 {
        return Err("手环空间不足，请清理后再安装模块".into());
    }
    Ok(())
}

pub(super) struct PackSource {
    pub sha256: String,
    pub path: PathBuf,
    pub theme_id: String,
    pub expected_bytes: u64,
    // 底层通过路径重新打开并流式读取，直到传输结束都要持有该文件。
    #[cfg(target_os = "android")]
    _fd: std::fs::File,
}

#[cfg(target_os = "android")]
fn memory_file(bytes: &[u8]) -> Result<(std::fs::File, PathBuf), String> {
    use rustix::fs::{MemfdFlags, SealFlags, fcntl_add_seals, memfd_create};
    use std::{io::Write, os::fd::AsRawFd};
    let fd = memfd_create("pf-pack", MemfdFlags::CLOEXEC | MemfdFlags::ALLOW_SEALING)
        .map_err(|_| "此手机无法创建安全的内存文件，已暂停导入")?;
    let mut file = std::fs::File::from(fd);
    file.write_all(bytes)
        .map_err(|_| "手机内存不足，请关闭其他应用后重试")?;
    fcntl_add_seals(
        &file,
        SealFlags::GROW | SealFlags::SHRINK | SealFlags::WRITE | SealFlags::SEAL,
    )
    .map_err(|_| "无法保护资源包内容，已暂停导入")?;
    let path = PathBuf::from(format!("/proc/self/fd/{}", file.as_raw_fd()));
    std::fs::File::open(&path).map_err(|_| "此手机不支持安全的内存传输")?;
    Ok((file, path))
}

pub(super) async fn prepare_pack(
    bytes: Arc<Vec<u8>>,
    expected: Option<String>,
    target: String,
    original: Option<PathBuf>,
) -> Result<PackSource, String> {
    tokio::task::spawn_blocking(move || {
        let meta = resource_pack::inspect(&bytes)?;
        check_pack(&meta, expected.as_deref(), &target)?;
        #[cfg(target_os = "android")]
        let (_fd, path) = {
            let _ = original;
            memory_file(&bytes)?
        };
        // 桌面端仅支持已有的本地文件。绝不把解密的付费包写入临时目录。
        #[cfg(not(target_os = "android"))]
        let path = original.ok_or("请使用安卓手机导入资源包")?;
        Ok(PackSource {
            sha256: crate::paid::sha256_hex(&bytes),
            path,
            theme_id: meta.theme_id,
            expected_bytes: meta.expanded_bytes + bytes.len() as u64,
            #[cfg(target_os = "android")]
            _fd,
        })
    })
    .await
    .map_err(|_| "资源包检查中断")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minimum_versions_allow_equal_and_newer_only() {
        let minimum = RuntimeMinRequirement { canopus_framework_revision: Some(3), corona_version: Some(7) };
        assert!(minimum.check_manager(2).unwrap_err().contains("扩展管理器版本过低"));
        assert!(minimum.check_engine(6).unwrap_err().contains("主题引擎版本过低"));
        for delta in [0, 1] {
            minimum.check_manager(3 + delta).unwrap();
            minimum.check_engine(7 + delta).unwrap();
        }
        RuntimeMinRequirement::default().check_manager(0).unwrap();
        RuntimeMinRequirement::default().check_engine(0).unwrap();
    }

    #[test]
    fn safe_mode_keeps_device_status_without_requiring_module_list() {
        let info = serde_json::from_value(json!({
            "frameworkRevision": 6, "safeMode": true, "moduleCount": 3, "safeModeReason": 7,
            "errorCode": 9, "flags": 1, "scanSummary": 4, "targetId": "band"
        })).unwrap();
        let reply = safe_runtime(&info);
        assert_eq!(reply["modules"], json!([]));
        assert_eq!(reply["modulesSkipped"], true);
        for (key, value) in json!(info).as_object().unwrap() {
            assert_eq!(&reply[key], value);
        }
    }

    #[test]
    fn repair_results_and_boot_errors_remain_distinct() {
        use CanopusResult::*;
        for result in [Accepted, Queued, Running] {
            assert_eq!(repair_result(result).unwrap(), json!({"status":"pending","rebootRequired":false}));
        }
        assert_eq!(repair_result(Completed).unwrap(), json!({"status":"completed","rebootRequired":false}));
        assert_eq!(repair_result(RebootRequired).unwrap(), json!({"status":"reboot_required","rebootRequired":true}));
        for result in [Rejected, Disallowed] {
            assert_eq!(repair_result(result).unwrap_err(), UNSUPPORTED_ACTION);
        }
        assert!(repair_result(Failed).unwrap_err().contains("失败"));
        assert!(boot_unsupported("This Supervisor does not support boot persistence"));
        assert!(boot_unsupported("Canopus boot persistence query returned Rejected"));
        for error in ["timed out", "disconnect", "Invalid Canopus boot persistence response", "Disallowed"] {
            assert!(!boot_unsupported(error));
        }
    }

    #[test]
    fn probe_timeout_excludes_connection_session_and_protocol_errors() {
        for error in ["Canopus request timed out", "TIMEOUT", "No response", "Response not received"] {
            assert!(is_probe_timeout(error), "{error}");
        }
        for error in [
            "device_not_connected: Canopus session closed",
            "Device component access failed",
            "Canopus RPC requires an authenticated encrypted L2 session",
            "Response channel closed",
            "Invalid Canopus device info size",
        ] {
            assert!(!is_probe_timeout(error), "{error}");
        }
    }

    #[test]
    fn module_preview_separates_empty_corrupt_missing_and_invalid_manifest() {
        assert!(inspect_module_bytes(&[]).err().unwrap().contains("为空"));
        assert!(inspect_module_bytes(b"bad").err().unwrap().contains("损坏"));
        for (name, expected) in [("other", "缺少"), ("manifest.json", "格式错误")] {
            let mut writer = tar::Builder::new(Vec::new());
            let mut header = tar::Header::new_ustar();
            header.set_size(1);
            header.set_mode(0o644);
            writer.append_data(&mut header, name, &b"{"[..]).unwrap();
            let bytes = writer.into_inner().unwrap();
            assert!(inspect_module_bytes(&bytes).err().unwrap().contains(expected));
        }
        assert_eq!(module_install_error("Canopus package is missing /tmp/private".into()),
            "模块缺少安装文件或素材");
    }

    fn sample_module(version: Value) -> Vec<u8> {
        let mut sample = json!({
            "schema":1,"module_id":"timer","name":"计时","canopus_abi":"2",
            "lifecycle":"removable",
            "artifacts":[{"target_id":"xiaomi-band-10-3.1.28","firmware_sha256":"00",
                "path":"module.elf","sha256":"00"}]
        });
        sample.as_object_mut().unwrap().extend(version.as_object().unwrap().clone());
        let sample = sample.to_string();
        let mut writer = tar::Builder::new(Vec::new());
        let mut header = tar::Header::new_ustar();
        header.set_size(sample.len() as u64);
        header.set_mode(0o644);
        writer
            .append_data(&mut header, "manifest.json", sample.as_bytes())
            .unwrap();
        writer.into_inner().unwrap()
    }

    #[test]
    fn module_versions_are_numeric_and_independent_of_display_labels() {
        for (fields, code) in [
            (json!({"version":"v1", "versionCode":8}), Some(8_u64)),
            (json!({"version":"v1", "version_code":7, "versionCode":8}), Some(7)),
            (json!({"version":"v1"}), None),
        ] {
            let preview = inspect_module_bytes(&sample_module(fields)).unwrap();
            assert_eq!(preview.version, "v1");
            assert_eq!(preview.version_code, code);
            assert_eq!(json!(preview)["versionCode"], json!(code));
        }
    }

    #[test]
    fn only_running_modules_with_matching_numeric_versions_are_duplicates() {
        let mut list = [CanopusDeviceModule {
            slot: 0, module_id: "timer".into(), version: 7, state: 9,
            lifecycle_class: 0, flags: 0, activation_error: 0,
        }];
        let same = json!({"module_id":"timer", "version_code":7});
        assert!(check_active_module(&same, &list).unwrap_err().contains("无需重复安装"));
        for fields in [json!({"module_id":"timer", "versionCode":8}), json!({"module_id":"timer"})] {
            assert!(check_active_module(&fields, &list).unwrap_err().contains("停用并重启"));
        }
        assert!(check_active_module(&json!({"module_id":"other"}), &list).is_ok());
        for state in [4, 5, 10] {
            list[0].state = state;
            assert!(check_active_module(&same, &list).is_ok());
        }
    }

    #[test]
    fn module_errors_distinguish_invalid_files_targets_and_device_responses() {
        for (raw, hint) in [
            ("Invalid Canopus tar entry: invalid header", "模块文件损坏"),
            ("Invalid Canopus manifest: invalid type", "模块文件损坏"),
            ("Canopus SHA-256 mismatch: resources/a", "模块文件损坏"),
            ("Canopus package has no artifact for exact target x", "不支持当前机型"),
            ("Canopus request timed out", "手环没有及时回复"),
            ("Response channel closed", "手环没有及时回复"),
            ("Canopus command 3 returned Disallowed", "手环未接受安装"),
            ("Canopus install returned Rejected", "手环未接受安装"),
            ("Canopus install returned Running", "手环未接受安装"),
            ("Canopus resource is too large: a", "4 MiB"),
            ("Canopus artifact must be an ELF of at most 4 MiB", "4 MiB"),
            ("Canopus session closed", "检查设备连接"),
            ("Invalid Canopus device info size", "检查设备连接"),
        ] {
            assert!(module_install_error(raw.into()).contains(hint), "{raw}");
        }
    }

    #[test]
    fn module_preview_uses_manifest_and_binds_the_entire_archive() {
        let mut bytes = sample_module(json!({"version_code":7}));
        let preview = inspect_module_bytes(&bytes).unwrap();
        assert_eq!(preview.module_id, "timer");
        assert_eq!(preview.name, "计时");
        assert_eq!(preview.version, "7");
        assert_eq!(preview.version_code, Some(7));
        assert_eq!(preview.targets, ["xiaomi-band-10-3.1.28"]);
        assert_eq!(preview.archive_sha256, crate::paid::sha256_hex(&bytes));
        assert!(canopus::package::prepare_install(&bytes, &preview.targets[0]).is_err());
        bytes.push(1);
        assert_ne!(preview.archive_sha256, crate::paid::sha256_hex(&bytes));
        assert!(inspect_module_bytes(b"not a module").is_err());
    }

    #[test]
    fn reject_ambiguous_inventory_before_reconciling_or_removing() {
        assert!(validate_id_list(["a", "b"].into_iter()).is_ok());
        assert!(validate_id_list(["a", "a"].into_iter()).is_err());
        assert!(validate_id_list(["a", " "].into_iter()).is_err());
        assert!(validate_id_list(std::iter::empty()).is_ok());
    }

    #[test]
    fn activity_and_actions_do_not_guess_pending_or_failed_states() {
        for state in [0, 10, 11, 14, 15, 16, 17, 18, 19, 20, 99] {
            assert_eq!(activity(state), (None, None));
            assert!(!allowed(state, "remove"));
            assert!(!allowed(state, "enable"));
        }
        assert_eq!(activity(4), (Some(false), Some(false)));
        assert_eq!(activity(5), (Some(true), Some(false)));
        assert!(allowed(5, "activate"));
        assert!(!allowed(4, "activate"));
        assert!(allowed(4, "enable"));
        assert!(allowed(9, "disable"));
        assert_eq!(activity(13), (Some(true), Some(true)));
    }

    #[test]
    fn target_and_theme_are_matched_without_family_fallback() {
        let pack = PackMeta {
            theme_id: "blue".into(),
            name: "Blue".into(),
            author: String::new(),
            version: String::new(),
            version_code: None,
            targets: vec!["xiaomi-band-10-3.1.28".into()],
            rules: 1,
            expanded_bytes: 1,
            materials_sha256: String::new(),
        };
        let target = "xiaomi-band-10-3.1.28";
        assert!(check_pack(&pack, Some("blue"), target).is_ok());
        assert!(check_pack(&pack, Some("red"), target).is_err());
        assert!(check_pack(&pack, Some("blue"), "xiaomi-band-10-3.1.33").is_err());
        assert!(check_pack(&pack, None, "xiaomi-band-10-pro-3.1.28").is_err());
    }
}
