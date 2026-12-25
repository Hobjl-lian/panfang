use super::download::{LIMIT, TemporaryFile};
use frontbridge::runtime::AppHandle;
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use tauri::Manager;
use tauri_plugin_fs::{FilePath, FsExt};

#[cfg(target_os = "android")]
mod intents {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::OnceLock;
    use tauri::{Emitter, EventTarget};

    const OPEN_EVENT: &str = "panfang://external-file/open";
    static APP: OnceLock<AppHandle> = OnceLock::new();
    static STATE: parking_lot::Mutex<IntentState> = parking_lot::Mutex::new(IntentState {
        ready: false,
        pending: VecDeque::new(),
    });

    #[derive(Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct OpenFile {
        uri: String,
        file_name: String,
        extension: String,
    }

    struct IntentState {
        ready: bool,
        pending: VecDeque<OpenFile>,
    }

    pub(crate) fn init(app: &AppHandle) {
        let _ = APP.set(app.clone());
    }

    pub(crate) fn frontend_ready(ready: bool) {
        let mut state = STATE.lock();
        state.ready = ready;
        if ready {
            if let Some(app) = APP.get() {
                for file in state.pending.drain(..) {
                    emit(app, file);
                }
            }
        }
    }

    fn emit(app: &AppHandle, file: OpenFile) {
        if let Err(error) = app.emit_to(EventTarget::webview_window("main"), OPEN_EVENT, file) {
            log::warn!("无法转发外部文件打开事件：{error}");
        }
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_com_wristry_app_MainActivity_receiveExternalFile(
        mut env: jni::JNIEnv<'_>,
        _activity: jni::objects::JObject<'_>,
        uri: jni::objects::JString<'_>,
        file_name: jni::objects::JString<'_>,
    ) {
        let (Ok(uri), Ok(file_name)) = (env.get_string(&uri), env.get_string(&file_name)) else {
            return;
        };
        let file_name = String::from(file_name);
        let Ok(extension) = incoming_extension(&file_name) else {
            return;
        };
        let uri = String::from(uri);
        if android_content_uri(&uri).is_err() {
            return;
        }
        let file = OpenFile { uri, file_name, extension };
        let mut state = STATE.lock();
        if state.ready {
            if let Some(app) = APP.get() {
                emit(app, file);
                return;
            }
        }
        if state.pending.len() == 16 {
            state.pending.pop_front();
        }
        state.pending.push_back(file);
    }
}

#[cfg(target_os = "android")]
pub(crate) use intents::{frontend_ready, init};

pub(super) mod deeplink {
    use std::collections::VecDeque;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    const MAX_URL_BYTES: usize = 64 * 1024;
    const MAX_PENDING: usize = 16;
    const PENDING_TTL: Duration = Duration::from_secs(300);

    #[derive(Clone, Debug, PartialEq, Eq)]
    pub(crate) struct ParsedDeepLink {
        pub scheme: String,
        pub target_plugin: Option<String>,
        pub payload: String,
    }

    struct PendingDeepLink {
        parsed: ParsedDeepLink,
        received_at: Instant,
    }

    static PENDING: parking_lot::Mutex<VecDeque<PendingDeepLink>> =
        parking_lot::Mutex::new(VecDeque::new());
    static FLUSHING: AtomicBool = AtomicBool::new(false);

    /// 解析 `panfang://`（优先）或 `astrobox://`（兼容）深链：
    /// - 仅允许这两个 scheme 且长度 <= 64 KiB；
    /// - 支持 `{scheme}://open?plugin=<插件名或ID>&data=<载荷>`（`data` 存在时作为 `DeeplinkAction` 载荷，与 AstroBox / `ab-plugin` 一致）；
    /// - 支持 `{scheme}://plugin/<插件名或ID>?...` 路径格式；
    /// - 绝不将完整 URL 或参数写入日志（保护 `token`/授权码）。
    pub(crate) fn parse_deeplink_url(raw: &str) -> Result<ParsedDeepLink, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.len() > MAX_URL_BYTES {
            return Err("DeepLink 长度无效".into());
        }
        let url = reqwest::Url::parse(trimmed).map_err(|_| "DeepLink 格式无效".to_string())?;
        let scheme = url.scheme().to_ascii_lowercase();
        if !matches!(scheme.as_str(), "panfang" | "astrobox") {
            return Err("不支持的 DeepLink 协议".into());
        }

        let mut target_plugin: Option<String> = None;
        let mut data_payload: Option<String> = None;
        for (k, v) in url.query_pairs() {
            match k.as_ref() {
                "plugin" | "plugin_id" | "pluginId" if !v.trim().is_empty() => {
                    if target_plugin.is_none() {
                        target_plugin = Some(v.trim().to_owned());
                    }
                }
                "data" if !v.is_empty() => {
                    if data_payload.is_none() {
                        data_payload = Some(v.into_owned());
                    }
                }
                _ => {}
            }
        }
        if target_plugin.is_none() {
            let host = url.host_str().unwrap_or("").to_ascii_lowercase();
            let mut segments = url
                .path_segments()
                .map(|s| s.filter(|part| !part.is_empty()).collect::<Vec<_>>())
                .unwrap_or_default();
            if host == "plugin" && !segments.is_empty() {
                target_plugin = Some(percent_decode_segment(segments.remove(0)));
            } else if segments.len() >= 2 && segments[0].eq_ignore_ascii_case("plugin") {
                target_plugin = Some(percent_decode_segment(segments[1]));
            }
        }
        let payload = data_payload.unwrap_or_else(|| trimmed.to_owned());
        Ok(ParsedDeepLink {
            scheme,
            target_plugin,
            payload,
        })
    }

    fn percent_decode_segment(raw: &str) -> String {
        let bytes = raw.as_bytes();
        let mut out = Vec::with_capacity(bytes.len());
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'%' && i + 2 < bytes.len() {
                if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                    out.push((hi << 4) | lo);
                    i += 3;
                    continue;
                }
            }
            out.push(bytes[i]);
            i += 1;
        }
        String::from_utf8_lossy(&out).trim().to_owned()
    }

    fn hex_val(b: u8) -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            b'A'..=b'F' => Some(b - b'A' + 10),
            _ => None,
        }
    }

    pub(crate) fn enqueue_raw(raw: &str) -> Result<(), String> {
        let parsed = parse_deeplink_url(raw)?;
        let now = Instant::now();
        {
            let mut queue = PENDING.lock();
            queue.retain(|item| now.duration_since(item.received_at) < PENDING_TTL);
            if queue.len() >= MAX_PENDING {
                queue.pop_front();
            }
            queue.push_back(PendingDeepLink {
                parsed,
                received_at: now,
            });
        }
        trigger_flush();
        Ok(())
    }

    pub(crate) fn trigger_flush() {
        if FLUSHING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        tauri::async_runtime::spawn(async {
            for attempt in 0..60 {
                let remaining = flush_once().await;
                if remaining == 0 {
                    break;
                }
                if attempt + 1 < 60 {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
            }
            FLUSHING.store(false, Ordering::Release);
            if !PENDING.lock().is_empty() && super::super::lifecycle::is_plugin_runtime_ready() {
                // 若在释放锁前又有新深链入队，补跑一次单轮检查（不再无限循环）
                let _ = flush_once().await;
            }
        });
    }

    pub(crate) async fn flush_once() -> usize {
        let items: Vec<PendingDeepLink> = {
            let now = Instant::now();
            let mut queue = PENDING.lock();
            queue.retain(|item| now.duration_since(item.received_at) < PENDING_TTL);
            queue.drain(..).collect()
        };
        if items.is_empty() {
            return 0;
        }
        let mut still_pending = Vec::new();
        for item in items {
            match super::super::lifecycle::dispatch_deeplink_to_plugin(
                item.parsed.target_plugin.as_deref(),
                &item.parsed.payload,
            )
            .await
            {
                Ok(true) => {}
                Ok(false) | Err(_) => still_pending.push(item),
            }
        }
        let remaining = still_pending.len();
        if remaining > 0 {
            let now = Instant::now();
            let mut queue = PENDING.lock();
            for item in still_pending.into_iter().rev() {
                if now.duration_since(item.received_at) < PENDING_TTL && queue.len() < MAX_PENDING
                {
                    queue.push_front(item);
                }
            }
            queue.len()
        } else {
            0
        }
    }

    #[cfg(target_os = "android")]
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_com_wristry_app_MainActivity_receiveDeepLink(
        mut env: jni::JNIEnv<'_>,
        _activity: jni::objects::JObject<'_>,
        url: jni::objects::JString<'_>,
    ) {
        let Ok(url) = env.get_string(&url) else {
            return;
        };
        // 严格脱敏：不打印 url 内容，避免 token 或授权码落入日志
        let _ = enqueue_raw(&String::from(url));
    }
}

#[tauri::command]
pub async fn plugin_dispatch_deeplink(
    window: super::MainWindow,
    url: String,
) -> Result<bool, String> {
    super::require_main(&window)?;
    let parsed = deeplink::parse_deeplink_url(&url)?;
    if super::lifecycle::dispatch_deeplink_to_plugin(
        parsed.target_plugin.as_deref(),
        &parsed.payload,
    )
    .await?
    {
        return Ok(true);
    }
    deeplink::enqueue_raw(&url)?;
    Ok(false)
}

const RESERVED: &[&str] = &[
    "abp", "crpack", "canopus", "rpk", "face", "bin", "zip", "pkg", "mwz", "abtheme",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedFile {
    path: PathBuf,
    file_name: String,
    size: u64,
    temporary: bool,
}

#[derive(Serialize)]
pub struct CleanupResult {
    removed: bool,
}

pub(super) fn extension(name: &str) -> Result<String, String> {
    checked_extension(name, false)
}

// 模块与资源包只转交盘坊主窗口，插件的注册、暂存与接管权限不变。
#[cfg(any(target_os = "android", test))]
fn incoming_extension(name: &str) -> Result<String, String> {
    checked_extension(name, true)
}

fn checked_extension(name: &str, host: bool) -> Result<String, String> {
    if name.len() > 255
        || name.starts_with('.')
        || name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
        || name.trim() != name
    {
        return Err("外部文件名无效".into());
    }
    let extension = Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if extension.is_empty()
        || extension.len() > 32
        || (RESERVED.contains(&extension.as_str())
            && !(host && matches!(extension.as_str(), "crpack" | "canopus")))
        || !extension
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        return Err("插件无法接管此文件后缀".into());
    }
    Ok(extension)
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let dir = root.join("plugin-external-staging");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let canonical = dir.canonicalize().map_err(|e| e.to_string())?;
    if canonical != dir {
        return Err("外部文件暂存目录无效".into());
    }
    Ok(dir)
}

fn validate_staged_path(dir: &Path, path: &Path) -> Result<(), String> {
    if path.parent() != Some(dir)
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
        || !path
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
    {
        return Err("只能清理插件外部文件暂存目录中的文件".into());
    }
    Ok(())
}

pub(super) fn staged_source(app: &AppHandle, path: &str, name: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    validate_staged_path(&directory(app)?, &path)?;
    let extension = extension(name)?;
    if !path
        .extension()
        .is_some_and(|ext| ext == extension.as_str())
        || !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= LIMIT)
    {
        return Err("外部暂存文件无效".into());
    }
    Ok(path)
}

fn cleanup(dir: &Path, path: &Path) -> Result<CleanupResult, String> {
    validate_staged_path(dir, path)?;
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => return Err("待清理路径不是普通文件".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(CleanupResult { removed: false });
        }
        Err(error) => return Err(error.to_string()),
    }
    fs::remove_file(path).map_err(|e| e.to_string())?;
    Ok(CleanupResult { removed: true })
}

#[cfg(any(target_os = "android", test))]
pub(super) fn android_content_uri(uri: &str) -> Result<reqwest::Url, String> {
    reqwest::Url::parse(uri).ok()
        .filter(|url| uri.starts_with("content://") && url.scheme() == "content" && url.has_host())
        .ok_or_else(|| "Android 外部文件必须使用系统授权的 content:// URI".into())
}

#[cfg(not(target_os = "android"))]
fn desktop_source(uri: &str, ext: &str) -> Result<FilePath, String> {
    let path = if uri.starts_with("file://") {
        if uri
                .to_ascii_lowercase()
                .replace("%2e", ".")
                .replace("%2f", "/")
                .replace("%5c", "\\")
                .split(['/', '\\'])
                .any(|part| part == "..")
        {
            return Err("外部文件 URI 包含路径穿越".into());
        }
        let url = reqwest::Url::parse(uri).map_err(|_| "外部文件 URI 无效")?;
        url.to_file_path().map_err(|_| "外部文件 URI 无效")?
    } else {
        PathBuf::from(uri)
    };
    if !path.is_absolute()
            || path
                .components()
                .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
            || !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file())
            || !path
                .file_name()
                .and_then(|s| s.to_str())
                .and_then(|name| extension(name).ok())
                .is_some_and(|actual| actual == ext)
    {
        return Err("外部文件路径无效".into());
    }
    Ok(FilePath::Path(path))
}

#[tauri::command]
pub async fn plugin_stage_external_file(
    window: super::MainWindow,
    app: AppHandle,
    uri: String,
    file_name: String,
) -> Result<StagedFile, String> {
    super::require_main(&window)?;
    let ext = extension(&file_name)?;
    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "android")]
        let source = FilePath::Url(android_content_uri(&uri)?);
        #[cfg(not(target_os = "android"))]
        let source = desktop_source(&uri, &ext)?;
        let mut options = tauri_plugin_fs::OpenOptions::new();
        options.read(true);
        let input = app.fs().open(source, options).map_err(|e| e.to_string())?;
        let file = TemporaryFile::new(&directory(&app)?, &ext);
        let mut output = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&file.0)
            .map_err(|e| e.to_string())?;
        let size = io::copy(&mut input.take(LIMIT + 1), &mut output).map_err(|e| e.to_string())?;
        if size > LIMIT || size == 0 {
            return Err("外部文件为空或超过 128 MiB".into());
        }
        output.sync_all().map_err(|e| e.to_string())?;
        let path = file.keep();
        Ok(StagedFile {
            path,
            file_name,
            size,
            temporary: true,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_cleanup_staged_file(
    window: super::MainWindow,
    app: AppHandle,
    path: String,
) -> Result<CleanupResult, String> {
    super::require_main(&window)?;
    tokio::task::spawn_blocking(move || cleanup(&directory(&app)?, Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reserved_suffixes_match_frontend_declarations() {
        let source = include_str!("../../../ui-react/src/plugin/installExtensions.ts");
        let (_, list) = source.split_once("RESERVED_INSTALL_EXTENSIONS: ReadonlySet<string> = new Set([").unwrap();
        let (list, _) = list.split_once("]);").unwrap();
        let frontend: Vec<_> = list.split('"').skip(1).step_by(2).collect();
        assert_eq!(frontend, RESERVED);
        for suffix in ["apk", "tar", "gz", "js", "wasm", "exe"] {
            assert_eq!(extension(&format!("example.{suffix}")).as_deref(), Ok(suffix));
        }
    }

    #[test]
    fn external_pack_is_reserved_for_the_app() {
        assert_eq!(incoming_extension("图标.CRPACK").as_deref(), Ok("crpack"));
        assert!(extension("图标.crpack").is_err());
        assert!(incoming_extension("../unsafe.crpack").is_err());
        assert_eq!(incoming_extension("module.canopus").as_deref(), Ok("canopus"));
        assert!(extension("module.canopus").is_err());
        assert!(incoming_extension("archive.abp").is_err());
    }

    #[test]
    fn android_external_files_require_a_content_provider_uri() {
        assert!(android_content_uri("content://example.provider/document/watchface").is_ok());
        for uri in ["file:///data/local/face.myext", "/data/local/face.myext",
            "https://example.com/face.myext", "content:///data/local/face.myext"] {
            assert!(android_content_uri(uri).is_err(), "{uri}");
        }
    }


    #[test]
    fn rejects_traversal_and_reserved_suffixes() {
        for suffix in RESERVED {
            assert!(extension(&format!("package.{}", suffix.to_ascii_uppercase())).is_err());
        }
        for name in [
            "../example.foo",
            "a\\example.foo",
            "C:example.foo",
            ".foo",
            "a.foo ",
            "a.🍀",
        ] {
            assert!(extension(name).is_err(), "{name}");
        }
        assert_eq!(extension("示例.CuStOm-1").unwrap(), "custom-1");
    }

    #[test]
    fn cleanup_only_removes_its_own_file() {
        let root = std::env::temp_dir().join(format!("panfang-staging-{}", uuid::Uuid::new_v4()));
        let dir = root.join("staging");
        fs::create_dir_all(&dir).unwrap();
        let name = format!("{}.custom", uuid::Uuid::new_v4());
        let inside = dir.join(&name);
        let outside = root.join(&name);
        let traversal = dir.join("..").join(&name);
        fs::write(&inside, b"test").unwrap();
        fs::write(&outside, b"outside").unwrap();
        assert!(cleanup(&dir, &outside).is_err());
        assert!(cleanup(&dir, &traversal).is_err());
        assert!(outside.is_file());
        assert!(cleanup(&dir, &inside).unwrap().removed);
        assert!(!cleanup(&dir, &inside).unwrap().removed);
        fs::remove_file(outside).unwrap();
        fs::remove_dir(dir).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn deeplink_parses_panfang_and_astrobox_schemes_safely() {
        let pf = deeplink::parse_deeplink_url(
            "panfang://open?plugin=%E7%9B%98%E5%9D%8A%E5%B7%A5%E5%85%B7%E7%AE%B1&data=job%3D123%26token%3Dabc",
        )
        .unwrap();
        assert_eq!(pf.scheme, "panfang");
        assert_eq!(pf.target_plugin.as_deref(), Some("盘坊工具箱"));
        assert_eq!(pf.payload, "job=123&token=abc");

        let ab = deeplink::parse_deeplink_url("astrobox://open?plugin=org.demo.app&data=ok").unwrap();
        assert_eq!(ab.scheme, "astrobox");
        assert_eq!(ab.target_plugin.as_deref(), Some("org.demo.app"));
        assert_eq!(ab.payload, "ok");

        let path_form = deeplink::parse_deeplink_url("panfang://plugin/org.demo.app?code=xyz").unwrap();
        assert_eq!(path_form.target_plugin.as_deref(), Some("org.demo.app"));
        assert!(path_form.payload.contains("code=xyz"));

        assert!(deeplink::parse_deeplink_url("https://example.com/open").is_err());
        assert!(deeplink::parse_deeplink_url("javascript:alert(1)").is_err());
        assert!(deeplink::parse_deeplink_url("").is_err());
    }
}
