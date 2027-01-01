use super::*;
use std::{
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};
use uuid::Uuid;

pub(super) fn save_failed() -> ToolError {
    error("saveFailed", "无法保存文件，请检查空间和文件权限")
}
pub(super) fn cache_dir(app: &AppHandle) -> Result<PathBuf> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|_| save_failed())?
        .join("device-tools");
    std::fs::create_dir_all(&root).map_err(|_| save_failed())?;
    // 进程异常退出后，之前的临时编号均已失效。仅清除此功能自己的缓存。
    static CLEAN: std::sync::Once = std::sync::Once::new();
    CLEAN.call_once(|| {
        if let Ok(items) = std::fs::read_dir(&root) {
            for item in items.flatten() {
                let path = item.path();
                if path.is_dir() {
                    let _ = std::fs::remove_dir_all(path);
                } else {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
    });
    Ok(root)
}

pub(super) fn check_space(path: &Path, bytes: u64) -> Result<()> {
    #[cfg(unix)]
    {
        let stats = rustix::fs::statvfs(path).map_err(|_| save_failed())?;
        let free = (stats.f_bavail as u64).saturating_mul(stats.f_frsize as u64);
        if free < bytes.saturating_add(1024 * 1024) {
            return Err(error("lowStorage", "手机可用空间不足，请清理后重试"));
        }
    }
    #[cfg(not(unix))]
    let _ = (path, bytes);
    Ok(())
}

fn safe_name(name: &str, fallback: &str) -> String {
    let leaf = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim()
        .trim_matches('.');
    let cleaned: String = leaf
        .chars()
        .filter(|c| !c.is_control() && !"<>:\"|?*".contains(*c))
        .take(64)
        .collect();
    if cleaned.trim().is_empty() {
        fallback.to_string()
    } else {
        cleaned
    }
}

#[derive(Clone)]
struct RecordingSource {
    target: DeviceTarget,
    identifier: Value,
    name: String,
    size: Option<u64>,
}
type Sources = HashMap<String, RecordingSource>;
static RECORDINGS: LazyLock<Mutex<Sources>> = LazyLock::new(Default::default);

fn recordings(target: &DeviceTarget, files: &[Value]) -> (Vec<Value>, Sources) {
    let mut sources = HashMap::new();
    let mut items = Vec::new();
    for file in files {
        let identifier = &file["identifier"];
        let name = safe_name(file["name"].as_str().unwrap_or_default(), "录音");
        let kind = file["media_type"]
            .as_str()
            .unwrap_or_default()
            .to_ascii_uppercase();
        let ext = Path::new(&name)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if identifier["thumbnail"] == true
            || matches!(kind.as_str(), "JPEG" | "PNG" | "MP4" | "QUICKTIME")
            || matches!(
                ext.as_str(),
                "jpg"
                    | "jpeg"
                    | "png"
                    | "heic"
                    | "webp"
                    | "gif"
                    | "mp4"
                    | "mov"
                    | "avi"
                    | "mkv"
                    | "thumb"
            )
        {
            continue;
        }
        let audio = matches!(kind.as_str(), "PCM" | "OPUS" | "SBC" | "MSBC")
            || matches!(
                ext.as_str(),
                "pcm"
                    | "opus"
                    | "sbc"
                    | "msbc"
                    | "wav"
                    | "mp3"
                    | "m4a"
                    | "amr"
                    | "aac"
                    | "ogg"
                    | "flac"
                    | "silk"
            );
        if !audio && !(kind.is_empty() && ext.is_empty() && file["duration_secs"].is_number()) {
            continue;
        }
        let exportable = identifier["id"]
            .as_str()
            .is_some_and(|s| !s.trim().is_empty());
        let key = Uuid::new_v4().to_string();
        let size = file["size"].as_u64().filter(|n| *n > 0);
        if exportable {
            let file_name = if ext.is_empty() && !kind.is_empty() {
                format!("{name}.{}", kind.to_ascii_lowercase())
            } else {
                name.clone()
            };
            sources.insert(
                key.clone(),
                RecordingSource {
                    target: target.clone(),
                    identifier: json!({"id":identifier["id"],"thumbnail":false}),
                    name: file_name,
                    size,
                },
            );
        }
        items.push(json!({"key":key,"name":name,"size":size,"durationSecs":file["duration_secs"],
            "createdAtMs":file["created_at_ms"],"mediaType":file["media_type"],"exportable":exportable}));
    }
    (items, sources)
}

#[tauri::command]
pub(crate) async fn device_recordings_list(
    window: WebviewWindow,
    target: DeviceTarget,
) -> Result<Value> {
    require_main(&window)?;
    let session = DeviceToolSession::start(&target, Tool::Recording).await?;
    let files = match session
        .call("media.file_list", json!({"compat":false}), 15)
        .await
    {
        Err(e)
            if matches!(
                e.code.as_str(),
                "unsupported" | "timeout" | "unknown" | "rejected"
            ) =>
        {
            session
                .call("media.file_list", json!({"compat":true}), 15)
                .await?
        }
        other => other?,
    };
    let (items, sources) = recordings(
        &session.target,
        files.as_array().ok_or_else(invalid_response)?,
    );
    session.check()?;
    *RECORDINGS.lock() = sources;
    Ok(json!({"items":items}))
}

fn check_log(status: &Value) -> Result<()> {
    match status.as_str() {
        Some("SUCCESS") => Ok(()),
        Some("NO_DATA") => Err(rejected("设备暂无可导出的日志")),
        Some("URL_DIRECT") => Err(error(
            "unsupported",
            "此设备仅支持在线提交日志，不能直接导出",
        )),
        Some("BUSY") => Err(error("busy", "设备正在整理日志，请稍后重试")),
        Some("FAIL") => Err(rejected("设备无法生成日志，请稍后重试")),
        _ => Err(invalid_response()),
    }
}

// 监听和触发在同一任务内并发轮询。任一侧失败时立即丢弃另一侧，不遗留后台接收任务。
async fn receive(
    session: &DeviceToolSession,
    dir: &Path,
    source: Option<&RecordingSource>,
    task: &Task,
) -> Result<Value> {
    let channels = if source.is_some() {
        vec![2, 3]
    } else {
        vec![2]
    };
    let (tx, rx) = tokio::sync::oneshot::channel();
    let ready = Mutex::new(Some(tx));
    let observer = task.clone();
    let progress = Arc::new(move |v: Value| match v["event"].as_str() {
        Some("ready") => {
            if let Some(tx) = ready.lock().take() {
                let _ = tx.send(());
            }
        }
        Some("progress") => observer.transfer(&v),
        _ => (),
    });
    let listen = session.with_progress(
        "mass.reverse_receive",
        json!({"channels":channels,"saveDir":dir,"timeoutMs":300000}),
        Some(progress),
        310,
    );
    let trigger = async {
        timeout(Duration::from_secs(8), rx)
            .await
            .map_err(|_| timed_out())?
            .map_err(|_| invalid_response())?;
        if let Some(recording) = source {
            session
                .call(
                    "media.request_files",
                    json!({"identifiers":[recording.identifier],"single":true}),
                    12,
                )
                .await?;
        } else {
            let response = session
                .call("report.device_log_export", json!({"timeoutMs":60000}), 65)
                .await?;
            check_log(&response["status"])?;
        }
        Ok::<(), ToolError>(())
    };
    let run = async {
        let (received, ()) = tokio::try_join!(listen, trigger)?;
        session.check()?;
        Ok(received)
    };
    let result = tokio::select! {
        outcome=run=>outcome,
        err=async{loop{
            tokio::time::sleep(Duration::from_millis(500)).await;
            if let Err(err)=session.check(){break err;}
        }}=>Err(err),
    };
    if result.is_err() {
        // 仍然持有同地址传输锁，清理完成后才允许下一次接收。
        let addr = &session.target.addr;
        let _ = rpc(
            "mass.clear_reverse_wait",
            json!({"addr":addr,"channels":channels}),
            None,
            3,
        )
        .await;
        if source.is_none() {
            let _ = rpc(
                "report.clear_device_log_wait",
                json!({"addr":addr}),
                None,
                3,
            )
            .await;
        }
    }
    result
}

struct Export {
    _dir: tempfile::TempDir,
    path: PathBuf,
    file_name: String,
    size: u64,
    created: Instant,
    saving: AtomicBool,
    task_id: String,
}
type Exports = HashMap<String, Arc<Export>>;
static EXPORTS: LazyLock<Mutex<Exports>> = LazyLock::new(Default::default);

fn reserve_save(exports: &Exports, id: &str) -> Result<Arc<Export>> {
    let item = exports
        .get(id)
        .filter(|e| e.created.elapsed() < TTL)
        .ok_or_else(|| error("saveFailed", "临时文件已过期，请重新导出"))?;
    if item.saving.swap(true, Ordering::AcqRel) {
        return Err(busy());
    }
    Ok(item.clone())
}

fn verify_file(dir: &Path, received: &Value) -> Result<(PathBuf, u64)> {
    let path = PathBuf::from(received["path"].as_str().ok_or_else(invalid_response)?);
    let size = received["size"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or_else(invalid_response)?;
    if path.parent() != Some(dir)
        || !std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() == size)
    {
        return Err(save_failed());
    }
    Ok((path, size))
}

async fn export(
    app: AppHandle,
    target: DeviceTarget,
    key: Option<String>,
    task: &Task,
) -> Result<Value> {
    let tool = if key.is_some() {
        Tool::Recording
    } else {
        Tool::Log
    };
    let session = DeviceToolSession::start(&target, tool).await?;
    let source = key
        .map(|key| {
            RECORDINGS
                .lock()
                .get(&key)
                .filter(|r| r.target == session.target)
                .cloned()
                .ok_or_else(|| rejected("录音列表已更新，请重新选择"))
        })
        .transpose()?;
    let expected = source.as_ref().and_then(|s| s.size);
    let root = cache_dir(&app)?;
    check_space(&root, expected.unwrap_or(0))?;
    let dir = tempfile::tempdir_in(&root).map_err(|_| save_failed())?;
    let _pause = pluginsystem::begin_resource_transfer();
    task.phase("waitingDevice", expected);
    let received = receive(&session, dir.path(), source.as_ref(), task).await?;
    let (path, size) = verify_file(dir.path(), &received)?;
    task.phase("verifying", Some(size));
    if expected.is_some_and(|n| n != size) {
        return Err(error("saveFailed", "录音接收不完整，请重新导出"));
    }
    let file_name = source.map(|s| s.name).unwrap_or_else(|| {
        let ext = Path::new(received["fileName"].as_str().unwrap_or_default())
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let ext = match ext.as_str() {
            "zip" | "gz" | "txt" | "log" | "bin" | "tar" => ext.as_str(),
            _ => "log",
        };
        format!(
            "设备日志-{}.{ext}",
            chrono::Local::now().format("%Y%m%d-%H%M%S")
        )
    });
    session.check()?;
    let id = Uuid::new_v4().to_string();
    let item = Export {
        _dir: dir,
        path,
        file_name: file_name.clone(),
        size,
        created: Instant::now(),
        saving: AtomicBool::new(false),
        task_id: task.id(),
    };
    EXPORTS.lock().insert(id.clone(), Arc::new(item));
    let expire = id.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(TTL).await;
        EXPORTS.lock().remove(&expire);
    });
    Ok(json!({"exportId":id,"fileName":file_name,"size":size}))
}

#[tauri::command]
pub(crate) async fn device_recording_export(
    window: WebviewWindow,
    app: AppHandle,
    target: DeviceTarget,
    record_key: String,
    task_id: String,
) -> Result<Value> {
    require_main(&window)?;
    let task = Task::begin(window, &target, task_id, "recordingExport")?;
    task.finish(
        export(app, target, Some(record_key), &task).await,
        "readyToSave",
    )
}

#[tauri::command]
pub(crate) async fn device_log_export(
    window: WebviewWindow,
    app: AppHandle,
    target: DeviceTarget,
    task_id: String,
) -> Result<Value> {
    require_main(&window)?;
    let task = Task::begin(window, &target, task_id, "logExport")?;
    task.finish(export(app, target, None, &task).await, "readyToSave")
}

fn copy_verified(mut input: impl std::io::Read, mut output: impl Write, size: u64) -> Result<()> {
    let copied = std::io::copy(&mut input, &mut output).map_err(|_| save_failed())?;
    output.flush().map_err(|_| save_failed())?;
    if copied != size {
        return Err(save_failed());
    }
    Ok(())
}

fn save_export(app: AppHandle, item: &Export) -> Result<bool> {
    let Some(destination) = app
        .dialog()
        .file()
        .set_file_name(&item.file_name)
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let input = std::fs::File::open(&item.path).map_err(|_| save_failed())?;
    let mut options = OpenOptions::new();
    options.read(false).write(true).create(true).truncate(true);
    let output = app
        .fs()
        .open(destination, options)
        .map_err(|_| save_failed())?;
    copy_verified(input, output, item.size)?;
    Ok(true)
}

#[tauri::command]
pub(crate) async fn device_export_save(
    window: WebviewWindow,
    app: AppHandle,
    export_id: String,
) -> Result<Value> {
    require_main(&window)?;
    // 确认编号时取强引用，弹窗期间既不占用设备锁，也不会被过期回收中断。
    let item = reserve_save(&EXPORTS.lock(), &export_id)?;
    let task = Task::resume(window, item.task_id.clone());
    task.phase("saving", None);
    let pending = item.clone();
    let result = tokio::task::spawn_blocking(move || save_export(app, &pending))
        .await
        .map_err(|_| save_failed())
        .and_then(|r| r);
    let phase = if matches!(result, Ok(true)) {
        EXPORTS.lock().remove(&export_id);
        "completed"
    } else {
        "readyToSave"
    };
    let saved = task.finish(result, phase);
    item.saving.store(false, Ordering::Release);
    let status = if saved? { "saved" } else { "canceled" };
    Ok(json!({"status":status,"fileName":item.file_name,"size":item.size}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recording_keys_never_expose_or_accept_device_identifiers() {
        let t = DeviceTarget {
            addr: "device".into(),
            connection_generation: 2,
        };
        let files = [
            json!({"name":"folder/memo.opus","identifier":{"id":"internal-id","thumbnail":false},"size":42,"duration_secs":30,"media_type":"OPUS","created_at_ms":23}),
            json!({"name":"missing.pcm","media_type":"PCM"}),
            json!({"name":"cover.jpg","media_type":"JPEG"}),
            json!({"name":"video.mp4","media_type":"MP4"}),
            json!({"name":"thumb.opus","identifier":{"id":"thumbnail","thumbnail":true}}),
            json!({"name":"other.bin"}),
        ];
        let (items, map) = recordings(&t, &files);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["name"], "memo.opus");
        assert_eq!(items[0]["durationSecs"], 30);
        assert_eq!(items[0]["createdAtMs"], 23);
        assert_eq!(items[0]["exportable"], true);
        assert_eq!(items[1]["exportable"], false);
        assert!(!json!(items).to_string().contains("internal-id"));
        assert!(!map.contains_key("internal-id"));
        let key = items[0]["key"].as_str().unwrap();
        assert_eq!(map[key].identifier["id"], "internal-id");
        assert_eq!(map[key].target, t);
        let newer = DeviceTarget {
            connection_generation: 3,
            ..t
        };
        assert_ne!(map[key].target, newer);
        assert!(!recordings(&newer, &files).1.contains_key(key));
        assert_eq!(map.len(), 1);
    }

    #[test]
    fn log_requires_success_and_distinguishes_all_failures() {
        assert!(check_log(&json!("SUCCESS")).is_ok());
        for (status, code) in [
            ("NO_DATA", "rejected"),
            ("URL_DIRECT", "unsupported"),
            ("BUSY", "busy"),
            ("FAIL", "rejected"),
            ("OTHER", "unknown"),
        ] {
            assert_eq!(check_log(&json!(status)).unwrap_err().code, code);
        }
        assert!(check_log(&Value::Null).is_err());
    }

    #[test]
    fn export_rejects_wrong_size_and_wrong_directory() {
        let dir = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.part");
        std::fs::write(&path, b"123").unwrap();
        let v = json!({"path":path,"size":3});
        assert_eq!(verify_file(dir.path(), &v).unwrap(), (path.clone(), 3));
        assert!(verify_file(second.path(), &v).is_err());
        assert!(verify_file(dir.path(), &json!({"path":path,"size":4})).is_err());
        assert!(copy_verified(&b"12"[..], std::io::sink(), 3).is_err());
        let mut bytes = Vec::new();
        copy_verified(&b"123"[..], &mut bytes, 3).unwrap();
        assert_eq!(bytes, b"123");
    }

    #[test]
    fn canceled_save_can_retry_then_expiry_defers_cleanup_until_dialog_closes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data.part");
        std::fs::write(&path, b"abc").unwrap();
        let mut entries = Exports::new();
        let entry = Export {
            _dir: dir,
            path: path.clone(),
            file_name: "memo.pcm".into(),
            size: 3,
            created: Instant::now(),
            saving: AtomicBool::new(false),
            task_id: "t".into(),
        };
        entries.insert("id".into(), Arc::new(entry));
        let active = reserve_save(&entries, "id").unwrap();
        assert!(reserve_save(&entries, "id").is_err());
        assert!(reserve_save(&entries, "bogus").is_err());
        active.saving.store(false, Ordering::Release);
        drop(active);
        let retry = reserve_save(&entries, "id").unwrap();
        entries.remove("id");
        assert!(path.exists());
        drop(retry);
        assert!(!path.exists());
        assert_eq!(TTL, Duration::from_secs(1800));
    }
}
