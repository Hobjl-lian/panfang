#![recursion_limit = "256"]

pub mod app_update;
mod authkey;
pub mod binface_cmd;
pub mod bridge;
pub mod cloud;
pub mod conn;
pub mod crash;
pub mod depth;
pub mod diag;
mod device_tools;
pub mod generator_cmd;
mod integrity;
pub mod market;
pub mod mi_log;
pub mod paid;
mod paid_supplement;
pub mod plugin;
mod resource_pack;
pub mod video;
pub mod watchface_bin;
pub mod watchface_edit;
pub mod watchface_imgcodec;
pub mod watchface_render;
pub mod wallpaper_gen;
pub mod vivo;

use bridge::AppState;

/// 实况照片：按照片文件名去系统媒体库找配对视频。
///
/// vivo（OriginOS）把实况照片存成「JPG + 同名 MP4」两个文件，网页的 file input
/// 只能拿到 JPG；这里由原生侧查同名视频，前端解析失败时自动调用，用户仍是单选一张。
#[tauri::command]
async fn live_photo_pair(
    app: tauri::AppHandle,
    name: String,
) -> Result<Option<livephoto::PairedVideo>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        // 读视频字节是阻塞操作（几 MB），放到阻塞线程池，别卡住 IPC
        tauri::async_runtime::spawn_blocking(move || {
            let lp = app.state::<livephoto::LivePhoto<tauri::Wry>>();
            lp.find_paired_video(&name)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, name);
        Ok(None)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 在创建运行时前注册 hook，setup 一拿到应用私有目录就启用落盘。
    crash::install();
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(inappbrowser::init())
        .plugin(apkinstaller::init())
        .plugin(livephoto::init())
        .plugin(matting::init())
        .plugin(connkeep::init())
        .plugin(pluginwebview::init())
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                plugin::clear_high_risk_confirmations();
            }
        })
        .setup(|app| {
            use tauri::{Listener, Manager};

            integrity::register(app.handle());
            let app_data_dir = app.path().app_data_dir().ok();
            if let Some(dir) = &app_data_dir {
                crash::attach(dir);
            }

            diag::init_logger(app_data_dir.clone());
            log::info!("[setup] logger ready");

            // Android 12 及以下的默认临时目录可能不可写。脚本插件启动时会
            // 用 tempfile 解包运行环境，须在加载任何插件前指定应用内部缓存。
            #[cfg(target_os = "android")]
            match app.path().app_cache_dir() {
                Ok(cache) => {
                    if std::fs::create_dir_all(&cache).is_err()
                        || tempfile::env::override_temp_dir(&cache).is_err_and(|old| old != cache)
                    {
                        log::warn!("[setup] 无法设置应用临时目录");
                    }
                }
                Err(_) => log::warn!("[setup] 无法获取应用缓存目录"),
            }

            if let Some(dir) = &app_data_dir {
                if let Err(err) = pluginsystem::v5::set_runtime_assets_dir(dir.join("runtime-assets")) {
                    log::warn!("[setup] failed to configure plugin runtime assets dir: {err:#}");
                }
            }

            // corelib ECS 运行时（进程内一次性初始化）
            static CORE_INIT: std::sync::Once = std::sync::Once::new();
            CORE_INIT.call_once(|| {
                corelib::ecs::init_runtime_default();
            });
            let core_runtime = corelib::asyncrt::build_runtime();
            let core_handle = core_runtime.handle().clone();

            // 蓝牙传输层：StdImp（bluest BLE + btclassic-spp 插件）
            bluetooth::stdimp::init(app.handle().clone())?;
            let _ = bluetooth::set_interface(Box::new(bluetooth::stdimp::StdImp::new(
                bluetooth::btinterface::ConnectType::BLE,
            )));

            // 失败打点：登记数据目录（之后任何一步失败都能上报，不需要再传路径）
            if let Some(dir) = app_data_dir.clone() {
                diag::init(dir.clone());
                // **启动时就用正确目录把付费上下文钉死**：它是进程级 OnceLock，
                // 谁先初始化谁定音——若让诊断打点抢先用了别的目录，留档/登录态会全部解不开
                // （2026-10-08 真机踩过）。这里先初始化一次，之后所有调用者都不可能改变它。
                //
                // 设备指纹在这之前已经由 apkinstaller 插件的 Kotlin 侧写好
                // （`paid/android_id`），Ctx 加载时直接读文件派生稳定指纹。
                let _ = paid::ctx(&paid::paid_dir(&dir));
                // 付费上下文就绪后，尝试投递上次 panic 的打点。
                crash::report_pending(&dir);
                // WebView 版本探测（Kotlin 在 super.onCreate 之前写好）：
                // 低于界面门槛就上报一次，用来判断「老的系统 WebView」到底影响多少台手机。
                diag::report_webview_probe(&dir);
            }

            // 手机型号/系统：只给失败打点区分设备用（第一次连不上手环时手环型号为空，
            // 后台光看 IP 会把两个买家并成一个人）。取不到就当没有，不影响任何功能。
            #[cfg(target_os = "android")]
            {
                use connkeep::ConnKeepExt;
                let handle = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    if let Ok(info) = handle.conn_keep().device_info() {
                        diag::set_phone_info(&info.model, &info.os);
                    }
                });
            }

            app.manage(AppState {
                core_runtime,
                core_handle: core_handle.clone(),
                mi_token: parking_lot::Mutex::new(None),
                mi_2fa: parking_lot::Mutex::new(None),
                mi_2fa_browser: parking_lot::Mutex::new(None),
                app_data_dir,
            });
            // 连接总管：掉线检测 + 自动重连 + 前台服务保活（心跳循环在它内部起）
            conn::init(app.handle().clone(), core_handle);
            // 快应用 Interconnect 消息常驻转发桥
            bridge::spawn_interconnect_bridge(app.handle().clone());
            // 插件子系统预备：仅加载 Rust 侧停用/权限/Kill Switch 持久化状态（损坏则 fail-closed），
            // 严禁在前端 FrontBridge 就绪握手前自动启动任何插件。
            if let Err(err) = plugin::setup_plugin_subsystem(app.handle()) {
                log::warn!("[setup] plugin subsystem entered fail-closed state: {err}");
            }
            #[cfg(target_os = "android")]
            plugin::init_external_file_intents(app.handle());
            // 原生 API 5 隔离容器销毁时同步释放 Rust 侧 web session（不依赖前端转发）
            app.listen(pluginwebview::EVENT_LIFECYCLE, |event| {
                if let Ok(lifecycle) =
                    serde_json::from_str::<pluginwebview::LifecycleEvent>(event.payload())
                {
                    if lifecycle.event == "closed" {
                        plugin::close_plugin_web_entry(
                            &lifecycle.plugin_id,
                            lifecycle.generation,
                            &lifecycle.session_id,
                        );
                    }
                    #[cfg(target_os = "android")]
                    if lifecycle.event == "opened" {
                        plugin::confirm_plugin_web_entry_opened(
                            &lifecycle.plugin_id,
                            lifecycle.generation,
                            &lifecycle.session_id,
                        );
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            device_tools::device_tool_capabilities,
            device_tools::device_sync_time,
            device_tools::device_set_language,
            device_tools::device_music_summary,
            device_tools::device_music_page,
            device_tools::device_music_remove,
            device_tools::device_music_upload,
            device_tools::device_playlist_members,
            device_tools::device_playlist_create,
            device_tools::device_playlist_rename,
            device_tools::device_playlist_delete,
            device_tools::device_playlist_change_songs,
            device_tools::device_recordings_list,
            device_tools::device_recording_export,
            device_tools::device_log_export,
            device_tools::device_export_save,
            device_tools::device_tool_task_status,
            bridge::start_scan,
            bridge::stop_scan,
            bridge::device_connect,
            bridge::device_confirm_connect,
            bridge::device_cancel_connect,
            bridge::device_ensure_bt_permissions,
            bridge::mi_fitness_status,
            bridge::open_package_settings,
            bridge::device_disconnect,
            bridge::miwear_disconnect,
            bridge::device_get_data,
            bridge::device_link_state,
            bridge::device_relink,
            vivo::vivo_binding_state,
            bridge::device_open_battery_settings,
            bridge::device_install,
            bridge::transport_profile_last,
            paid::paid_device_screen,
            paid::paid_status,
            paid::paid_bind_mode,
            paid::paid_set_base,
            paid::paid_bind,
            paid::paid_binding_begin,
            paid::paid_binding_cancel,
            paid::paid_binding_confirm,
            paid::paid_bind_oauth_start,
            paid::paid_bind_oauth_poll,
            paid::paid_claim_order,
            paid::paid_wearables,
            paid::paid_plugin_authorize,
            paid_supplement::paid_supplement_transfer,
            paid_supplement::paid_supplement_cancel,
            paid::paid_unbind,
            paid::paid_list,
            paid::paid_installs_get,
            paid::paid_latest_file,
            paid::paid_install,
            paid::discard_paid_batch,
            paid::paid_install_stop_after_current,
            paid::cancel_paid_install,
            market::growth_pulse,
            market::market_list,
            market::market_order,
            market::market_v2_home,
            market::market_resolve_bundle,
            market::resource_changelogs,
            market::market_install,
            market::market_trial_manifest,
            market::market_trial_install,
            market::market_uninstall,
            bridge::device_install_payload,
            bridge::local_payload_probe,
            bridge::bin_inspect_info,
            bridge::watchface_get_list,
            bridge::watchface_set_current,
            bridge::watchface_uninstall,
            bridge::quickapp_get_list,
            bridge::quickapp_uninstall,
            cloud::xiaomi_login,
            cloud::xiaomi_web_login_start,
            cloud::xiaomi_2fa_url,
            cloud::xiaomi_2fa_open,
            cloud::xiaomi_complete_2fa,
            cloud::xiaomi_complete_2fa_sts,
            cloud::xiaomi_restore,
            cloud::xiaomi_logout,
            mi_log::xiaomi_open_mi_fitness,
            mi_log::xiaomi_read_log_keys,
            mi_log::xiaomi_list_bonded_bt,
            mi_log::xiaomi_log_devices_save,
            mi_log::xiaomi_log_devices_load,
            mi_log::xiaomi_log_devices_clear,
            binface_cmd::watchface_bin_inspect,
            binface_cmd::watchface_bin_style_thumbs,
            binface_cmd::watchface_bin_extract_style,
            binface_cmd::watchface_edit_model,
            binface_cmd::watchface_layer_model,
            binface_cmd::watchface_render_preview,
            binface_cmd::watchface_compose_photo,
            binface_cmd::watchface_default_wallpaper,
            bridge::watchface_apply_edit,
            bridge::watchface_sync_slots,
            bridge::watchface_album_get,
            bridge::watchface_archive_list,
            market::watchface_install_sources,
            bridge::watchface_archive_get,
            bridge::watchface_archive_photo_flags,
            bridge::watchface_archive_previews,
            bridge::open_external,
            live_photo_pair,
            bridge::app_version,
            bridge::watchface_photos_load,
            bridge::watchface_photos_save,
            diag_recent,
            diag_report,
            diag::trace::diag_ui_error,
            diag::diag_export,
            diag::diag_share,
            diag::diag_local_check,
            diag::diag_upload_ticket,
            diag::diag_ticket_feedback,
            diag::diag_ticket_status,
            diag_open_bt_settings,
            diag_open_app_settings,
            system_bars_light,
            install_back_lock,
            keep_screen_on,
            open_webview_settings,
            generator_cmd::watchface_generator_plan,
            generator_cmd::watchface_generator_render,
            generator_cmd::watchface_generator_frame,
            generator_cmd::watchface_generator_cached,
            generator_cmd::watchface_generator_clear,
            app_update::app_update_check,
            video::video_templates,
            video::video_frame_asset,
            video::video_project_create,
            video::video_project_list,
            video::video_projects_overview,
            video::video_project_get,
            video::video_project_install,
            video::video_project_recovery_available,
            video::video_project_clear,
            video::video_project_delete,
            video::video_project_update_meta,
            video::video_bg_photo_put,
            video::video_compose_bg,
            video::video_frame_reset,
            video::video_frame_put,
            video::video_job_prepare,
            video::video_job_create,
            video::video_job_status,
            video::video_job_fetch,
            video::video_job_delete,
            depth::depth_model_status,
            depth::depth_model_download,
            depth::depth_templates,
            depth::depth_segment_photo,
            depth::depth_matting_release,
            depth::depth_build_bin,
            depth::depth_install_bin,
            depth::depth_projects_list,
            depth::depth_projects_count,
            depth::depth_project_save,
            depth::depth_project_load,
            depth::depth_project_install,
            depth::depth_project_delete,
            plugin::plugin_frontend_ready,
            plugin::plugin_cancel_all_pending,
            plugin::plugin_list_installed,
            plugin::plugin_install_from_file,
            plugin::plugin_set_enabled,
            plugin::plugin_uninstall,
            plugin::plugin_get_permissions,
            plugin::plugin_set_permission,
            plugin::plugin_revoke_all_permissions,
            plugin::plugin_open_web_entry,
            plugin::plugin_web_request,
            plugin::plugin_runtime_status,
            plugin::plugin_runtime_download_cpython,
            plugin::plugin_runtime_cancel_cpython,
            plugin::plugin_trigger_ui_render,
            plugin::plugin_dispatch_ui_event,
            plugin::plugin_list_cards,
            plugin::plugin_stop_execution,
            plugin::plugin_cancel_queue_task,
            plugin::plugin_queue_task_status,
            plugin::plugin_apply_kill_switch,
            plugin::plugin_install_from_url,
            plugin::plugin_install_from_market,
            plugin::plugin_dispatch_resource_install,
            plugin::transfer_scheduler::issue_high_risk_write_approval,
            plugin::transfer_scheduler::respond_high_risk_write_confirm,
            plugin::plugin_enqueue_canopus_install,
            plugin::inspect_resource_pack,
            plugin::inspect_canopus_module,
            plugin::quickapp_launch,
            plugin::resource_canopus_repair,
            plugin::resource_boot_persistence,
            plugin::resource_set_boot_persistence,
            plugin::resource_runtime,
            plugin::resource_pack_resume_info,
            plugin::resource_packs,
            plugin::resource_module_action,
            plugin::plugin_stage_external_file,
            plugin::plugin_cleanup_staged_file,
            plugin::plugin_dispatch_deeplink,
            plugin::plugin_market_request,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// 系统栏图标明暗（仅移动端有实际效果，桌面端 no-op）：
/// 浅色页传 true（深色图标），深色页（裁剪页）传 false（白色图标）。
#[tauri::command]
fn system_bars_light(app: tauri::AppHandle, light: bool) -> Result<(), String> {
    use inappbrowser::InappbrowserExt;
    app.inappbrowser()
        .set_system_bars(light)
        .map_err(|err| err.to_string())
}

/// 安装进行中锁死返回键（安卓的物理返回与侧滑手势都吞掉，App 退不出去）：
/// 前端在进度页置 true、装完或出错置 false。只锁返回键，不拦 Home（切后台不打断传输）。
#[tauri::command]
fn install_back_lock(app: tauri::AppHandle, locked: bool) -> Result<(), String> {
    use inappbrowser::InappbrowserExt;
    app.inappbrowser()
        .set_back_lock(locked)
        .map_err(|err| err.to_string())
}

/// 安装进行中保持屏幕常亮（安卓；桌面端 no-op）：
/// 用户放着不动等安装时屏幕会按系统超时熄掉，息屏后 App 进入 cached 状态、
/// 进程可能被系统（及各 ROM 省电策略）冻结，传输就停在半路。
/// 与 install_back_lock 同一处调用、同一生命周期，装完或出错立刻放开。
#[tauri::command]
fn keep_screen_on(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    use inappbrowser::InappbrowserExt;
    app.inappbrowser()
        .set_keep_screen_on(on)
        .map_err(|err| err.to_string())
}

/// 打开系统 WebView 的应用详情页（安卓版本门禁页的「去更新」按钮；桌面端 no-op）。
#[tauri::command]
fn open_webview_settings(app: tauri::AppHandle) -> Result<(), String> {
    use inappbrowser::InappbrowserExt;
    app.inappbrowser()
        .open_webview_settings()
        .map_err(|err| err.to_string())
}

/// 打开系统蓝牙设置页（用于蓝牙关闭时的快捷跳转）。
#[tauri::command]
async fn diag_open_bt_settings(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        tauri::async_runtime::spawn_blocking(move || app.conn_keep().open_bluetooth_settings())
            .await
            .map_err(|err| err.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("系统蓝牙设置仅安卓版可用".into())
    }
}

/// 打开盘坊的 Android 应用权限设置页（用于蓝牙/定位权限缺失时的快捷跳转）。
#[tauri::command]
async fn diag_open_app_settings(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        tauri::async_runtime::spawn_blocking(move || app.conn_keep().open_app_settings())
            .await
            .map_err(|err| err.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("应用权限设置仅安卓版可用".into())
    }
}

/// 「反馈」页用：最近几条失败打点 + 版本号，让买家一键复制给开发者。
/// 只含排障字段（步骤/错误码/一句话/机型），不含账号、不含表盘内容。
#[tauri::command]
fn diag_recent() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "app_version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "recent": diag::recent(),
    }))
}

/// 前端上报一次失败（前端才是「所有错误都被翻译成一句操作指引」的地方）。
#[tauri::command]
fn diag_report(
    step: String,
    code: String,
    message: String,
    device_model: Option<String>,
    info: Option<bool>,
) {
    if info == Some(true) {
        diag::info(&step, &code, &message, device_model.as_deref());
    } else {
        diag::report(&step, &code, &message, device_model.as_deref());
    }
}

/// **开发期命令门闩**：这些命令是设计流水线/联调用的（批量导出素材图、切测试服务器等），
/// 界面上没有入口，但注册进正式包就等于「拿到包的人都能调用」。release 构建一律拒绝。
///
/// 正式包里需要放行某条命令时，把它调用处的 `dev_only(...)` 去掉即可。
pub(crate) fn dev_only(what: &str) -> Result<(), String> {
    if cfg!(debug_assertions) {
        Ok(())
    } else {
        Err(format!("{what}在当前版本不可用"))
    }
}

#[cfg(test)]
mod cpython_asset_tests {
    use pluginsystem::v5::{
        CPYTHON_ASSET_FILENAME, CPYTHON_ASSET_SIZE, CpythonAssetStatus,
        check_cpython_asset_status, is_cpython_asset_ready, set_runtime_assets_dir,
        verify_cpython_asset_file,
    };
    use std::path::PathBuf;

    fn upstream_runtime_assets_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../repos/AstroBox-NG/src-tauri/modules/pluginsystem/runtime-assets")
    }

    #[test]
    fn verify_cpython_asset_distinguishes_missing_corrupted_read_error_and_ready() {
        let base = std::env::temp_dir().join(format!(
            "panfang-cpython-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();

        // 1. 缺失
        let missing = base.join("missing.zip");
        assert_eq!(verify_cpython_asset_file(&missing), CpythonAssetStatus::Missing);

        // 2. 目录非普通文件
        let as_dir = base.join("as-dir");
        std::fs::create_dir_all(&as_dir).unwrap();
        assert!(matches!(
            verify_cpython_asset_file(&as_dir),
            CpythonAssetStatus::ReadError(_)
        ));

        // 3. 大小不符
        let wrong_size = base.join("wrong-size.zip");
        std::fs::write(&wrong_size, b"short").unwrap();
        assert!(matches!(
            verify_cpython_asset_file(&wrong_size),
            CpythonAssetStatus::Corrupted(_)
        ));

        // 4. 同尺寸全零损坏文件：必须被 SHA-256 拒绝，不能误报就绪
        let same_size_bad = base.join("same-size-bad.zip");
        {
            let file = std::fs::File::create(&same_size_bad).unwrap();
            file.set_len(CPYTHON_ASSET_SIZE).unwrap();
        }
        assert!(matches!(
            verify_cpython_asset_file(&same_size_bad),
            CpythonAssetStatus::Corrupted(ref msg) if msg.contains("SHA-256")
        ));

        // 5. 真实上游压缩包校验通过
        let real_dir = upstream_runtime_assets_dir();
        let real_file = real_dir.join(CPYTHON_ASSET_FILENAME);
        assert_eq!(verify_cpython_asset_file(&real_file), CpythonAssetStatus::Ready);

        // 6. OnceLock 重复配置：同路径幂等，不同路径显式报错
        set_runtime_assets_dir(real_dir.clone()).unwrap();
        set_runtime_assets_dir(real_dir.clone()).unwrap();
        assert_eq!(check_cpython_asset_status(), CpythonAssetStatus::Ready);
        assert!(is_cpython_asset_ready());
        let err = set_runtime_assets_dir(base.clone()).unwrap_err();
        assert!(err.to_string().contains("already configured"));

        let _ = std::fs::remove_dir_all(&base);
    }
}
