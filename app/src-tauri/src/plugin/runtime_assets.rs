use super::download::{download_verified, parse_hash, parse_url};
use frontbridge::runtime::AppHandle;
use parking_lot::Mutex;
use pluginsystem::v5::{
    CPYTHON_ASSET_SHA256, CPYTHON_ASSET_SIZE, CpythonAssetStatus, cpython_asset_path,
    verify_cpython_asset_file,
};
use serde::Serialize;
use tauri::Emitter;
use tokio::sync::watch;

const UPSTREAM: &str = "https://github.com/brettcannon/cpython-wasi-build/releases/download/v3.15.2/python-3.15.2-wasi_sdk-33.zip";
const PROGRESS_EVENT: &str = "astrobox://pluginsystem/runtime-progress";
static DOWNLOAD: Mutex<Download> = Mutex::new(Download {
    status: None,
    cancel: None,
});

struct Download {
    status: Option<RuntimeStatus>,
    cancel: Option<watch::Sender<()>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    stage: &'static str,
    version: &'static str,
    expected_sha256: String,
    expected_bytes: u64,
    downloaded_bytes: u64,
    progress: f64,
    message: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn status(stage: &'static str, bytes: u64, error: Option<String>) -> RuntimeStatus {
    RuntimeStatus {
        stage,
        version: "3.15.2",
        expected_sha256: hex::encode(CPYTHON_ASSET_SHA256),
        expected_bytes: CPYTHON_ASSET_SIZE,
        downloaded_bytes: bytes,
        progress: (bytes as f64 / CPYTHON_ASSET_SIZE as f64).min(1.0),
        message: match stage {
            "ready" => "CPython 运行环境已就绪",
            "downloading" => "正在下载 CPython 运行环境",
            "verifying" => "正在校验 CPython 运行环境",
            "canceled" => "CPython 下载已取消",
            "error" => "CPython 运行环境准备失败",
            _ => "等待下载 CPython 运行环境",
        },
        error,
    }
}

fn report(app: &AppHandle, state: &mut Download, status: RuntimeStatus) -> RuntimeStatus {
    let _ = app.emit(PROGRESS_EVENT, &status);
    state.status = Some(status.clone());
    status
}

#[tauri::command]
pub async fn plugin_runtime_status(window: super::MainWindow) -> Result<RuntimeStatus, String> {
    super::require_main(&window)?;
    if let Some(status) = DOWNLOAD.lock().status.clone() {
        return Ok(status);
    }
    let path = cpython_asset_path().ok_or("运行时资产目录尚未初始化")?;
    let checked = tokio::task::spawn_blocking(move || verify_cpython_asset_file(&path))
        .await
        .map_err(|e| e.to_string())?;
    let disk_status = match checked {
        CpythonAssetStatus::Ready => status("ready", CPYTHON_ASSET_SIZE, None),
        CpythonAssetStatus::Missing => status("waiting_runtime", 0, None),
        _ => status("error", 0, Some("CPython 运行时资产校验失败".into())),
    };
    Ok(DOWNLOAD.lock().status.clone().unwrap_or(disk_status))
}

#[tauri::command]
pub async fn plugin_runtime_download_cpython(
    window: super::MainWindow,
    app: AppHandle,
    force_redownload: bool,
    download_url: Option<String>,
    fallback_url: Option<String>,
    expected_sha256: Option<String>,
) -> Result<RuntimeStatus, String> {
    super::require_main(&window)?;
    if let Some(expected) = expected_sha256 {
        if parse_hash(&expected)? != CPYTHON_ASSET_SHA256 {
            return Err("运行时清单的 SHA-256 与内置版本不符".into());
        }
    }
    let mut urls = Vec::new();
    for url in [
        download_url.as_deref(),
        fallback_url.as_deref(),
        Some(UPSTREAM),
    ]
    .into_iter()
    .flatten()
    {
        let url = parse_url(url)?;
        if !urls.contains(&url) {
            urls.push(url);
        }
    }
    let target = cpython_asset_path().ok_or("运行时资产目录尚未初始化")?;
    let directory = target.parent().ok_or("运行时资产目录无效")?;
    if !force_redownload {
        let current = plugin_runtime_status(window).await?;
        if current.stage == "ready" {
            if let Err(err) = super::lifecycle::restart_waiting_runtime_plugins().await {
                log::warn!("CPython 已就绪，但重启等待中的 Python 插件失败：{err}");
            }
            return Ok(current);
        }
    }
    let mut cancel = {
        let mut state = DOWNLOAD.lock();
        if state.cancel.is_some() {
            return Ok(state.status.clone().expect("active download has a status"));
        }
        let (tx, rx) = watch::channel(());
        state.cancel = Some(tx);
        report(&app, &mut state, status("downloading", 0, None));
        rx
    };
    let result = tokio::select! {
        biased;
        _ = cancel.changed() => None,
        download = download_verified(&urls, directory, "part", CPYTHON_ASSET_SHA256,
            Some(CPYTHON_ASSET_SIZE), |bytes, verifying| {
                let mut state = DOWNLOAD.lock();
                if state.status.as_ref().is_some_and(|s| s.stage != "canceled") {
                    report(&app, &mut state, status(if verifying { "verifying" } else { "downloading" }, bytes, None));
                }
            }) => Some(download),
    };
    let (renamed_ok, early_final) = {
        let mut state = DOWNLOAD.lock();
        if state.status.as_ref().is_some_and(|s| s.stage == "canceled") {
            state.cancel = None;
            (false, Some(report(&app, &mut state, status("canceled", 0, None))))
        } else {
            match result {
                Some(Ok(file)) => match std::fs::rename(&file.0, &target) {
                    Ok(()) => (true, None),
                    Err(error) => {
                        state.cancel = None;
                        (
                            false,
                            Some(report(
                                &app,
                                &mut state,
                                status("error", 0, Some(error.to_string())),
                            )),
                        )
                    }
                },
                Some(Err(error)) => {
                    state.cancel = None;
                    (
                        false,
                        Some(report(&app, &mut state, status("error", 0, Some(error)))),
                    )
                }
                None => {
                    state.cancel = None;
                    (false, Some(report(&app, &mut state, status("canceled", 0, None))))
                }
            }
        }
    };
    if let Some(final_status) = early_final {
        return match final_status.error.clone() {
            Some(error) => Err(error),
            None => Ok(final_status),
        };
    }
    if renamed_ok {
        if let Err(err) = super::lifecycle::restart_waiting_runtime_plugins().await {
            log::warn!("CPython 下载完成，但重启等待中的 Python 插件失败：{err}");
        }
    }
    let final_status = {
        let mut state = DOWNLOAD.lock();
        state.cancel = None;
        report(&app, &mut state, status("ready", CPYTHON_ASSET_SIZE, None))
    };
    match final_status.error.clone() {
        Some(error) => Err(error),
        None => Ok(final_status),
    }
}

#[tauri::command]
pub fn plugin_runtime_cancel_cpython(
    window: super::MainWindow,
    app: AppHandle,
) -> Result<(), String> {
    super::require_main(&window)?;
    let mut state = DOWNLOAD.lock();
    if let Some(cancel) = &state.cancel {
        cancel.send_replace(());
        report(&app, &mut state, status("canceled", 0, None));
    }
    Ok(())
}
