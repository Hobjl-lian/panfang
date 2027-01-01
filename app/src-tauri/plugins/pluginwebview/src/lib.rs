//! pluginwebview：盘坊 API 5 插件独立隔离 WebView 容器（Android 原生 + Desktop 安全降级）。
//!
//! Android 端通过完全独立于 Tauri 主 WebView 的 `android.webkit.WebView` 承载 API 5 插件页面：
//! - 绝不挂载任何 Tauri IPC / `window.__TAURI__` / `window.__TAURI_INTERNALS__` / `window.ipc`；
//! - 关闭本地文件/内容/多窗/弹窗/表单/定位权限；
//! - `shouldInterceptRequest` 严格白名单放行内存虚拟源并注入独立 CSP 响应头，其余请求全部 403；
//! - `shouldOverrideUrlLoading` 阻断一切顶层与非初始子帧导航劫持；
//! - 完整实现 `@astrobox/plugin-v5` 的 `MessageChannel` / `MessagePort` 握手、并发 8、256 KiB payload、
//!   `safe-area`、`back-progress`、`navigate-back` 与 `navigation-state`（标题 120 字符截断）。

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime};

pub mod models;
pub mod staging;

#[cfg(target_os = "android")]
mod mobile;
#[cfg(not(target_os = "android"))]
mod desktop;

pub use models::*;

#[cfg(target_os = "android")]
pub use mobile::PluginWebView;
#[cfg(not(target_os = "android"))]
pub use desktop::PluginWebView;

/// 主 crate 访问扩展：`app.plugin_webview()`。
pub trait PluginWebViewExt<R: Runtime> {
    fn plugin_webview(&self) -> &PluginWebView<R>;
}

impl<R: Runtime, T: Manager<R>> PluginWebViewExt<R> for T {
    fn plugin_webview(&self) -> &PluginWebView<R> {
        self.state::<PluginWebView<R>>().inner()
    }
}

#[tauri::command]
fn open<R: Runtime>(
    app: AppHandle<R>,
    request: OpenPluginWebViewRequest,
) -> Result<PluginWebViewStatus> {
    app.plugin_webview().open(request)
}

#[tauri::command]
fn close<R: Runtime>(
    app: AppHandle<R>,
    request: ClosePluginWebViewRequest,
) -> Result<PluginWebViewStatus> {
    app.plugin_webview().close(request)
}

#[tauri::command]
fn post_response<R: Runtime>(
    app: AppHandle<R>,
    request: PostWebResponseRequest,
) -> Result<PluginWebViewStatus> {
    app.plugin_webview().post_response(request)
}

#[tauri::command]
async fn confirm_permission<R: Runtime>(
    app: AppHandle<R>,
    request: ConfirmPermissionRequest,
) -> Result<ConfirmPermissionResult> {
    app.plugin_webview().confirm_permission(request).await
}

#[tauri::command]
fn post_event<R: Runtime>(
    app: AppHandle<R>,
    request: PostWebEventRequest,
) -> Result<PluginWebViewStatus> {
    app.plugin_webview().post_event(request)
}

#[tauri::command]
fn update_safe_area<R: Runtime>(
    app: AppHandle<R>,
    request: UpdateSafeAreaRequest,
) -> Result<PluginWebViewStatus> {
    app.plugin_webview().update_safe_area(request)
}

#[tauri::command]
fn get_security_probe_html<R: Runtime>(app: AppHandle<R>) -> String {
    app.plugin_webview().get_security_probe_html()
}

#[tauri::command]
async fn stage_abp_uri<R: Runtime>(
    app: AppHandle<R>,
    request: StageAbpUriRequest,
) -> Result<StagedAbpFile> {
    tauri::async_runtime::spawn_blocking(move || app.plugin_webview().stage_abp_uri(request))
        .await
        .map_err(|e| Error::Io(format!("stage_abp_uri task join error: {e}")))?
}

#[tauri::command]
async fn cleanup_staged_abp<R: Runtime>(
    app: AppHandle<R>,
    request: CleanupStagedAbpRequest,
) -> Result<CleanupStagedAbpResult> {
    tauri::async_runtime::spawn_blocking(move || app.plugin_webview().cleanup_staged_abp(request))
        .await
        .map_err(|e| Error::Io(format!("cleanup_staged_abp task join error: {e}")))?
}

/// 初始化插件（主控在 `app/src-tauri/src/lib.rs` 中 `.plugin(pluginwebview::init())` 一行挂载）。
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("pluginwebview")
        .invoke_handler(tauri::generate_handler![
            open,
            close,
            post_response,
            post_event,
            confirm_permission,
            update_safe_area,
            get_security_probe_html,
            stage_abp_uri,
            cleanup_staged_abp,
        ])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let plugin = mobile::init(app, api)?;
            #[cfg(not(target_os = "android"))]
            let plugin = desktop::init(app, api)?;
            app.manage(plugin);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    #[test]
    fn host_close_state_accepts_only_the_host_boolean() {
        let event = |kind: &str, payload: &str| super::PostWebEventRequest {
            session_id: "sess-1".into(),
            event_type: kind.into(),
            payload: payload.into(),
        }.validate_and_normalize();
        for busy in [true, false] {
            let payload = serde_json::json!({"hostNeedsCloseConfirmation": busy}).to_string();
            let request = event("host-close-state", &payload).unwrap();
            assert_eq!(request.event_type, "host-close-state");
            assert_eq!(request.payload, payload);
        }
        for invalid in [
            "{}", r#"{"needsCloseConfirmation":false}"#,
            r#"{"hostNeedsCloseConfirmation":"false"}"#,
            r#"{"hostNeedsCloseConfirmation":true,"needsCloseConfirmation":false}"#,
        ] {
            assert!(event("host-close-state", invalid).is_err());
        }
        for kind in ["host-exit-ready", "host-request-back"] {
            assert_eq!(event(kind, "null").unwrap().event_type, kind);
            assert!(event(kind, "{}").is_err());
        }
        assert!(event("navigation-state", r#"{"hostNeedsCloseConfirmation":false}"#).is_err());
    }

    use super::*;

    #[test]
    fn permission_prompt_wire_format_and_desktop_fallback() {
        let args = serde_json::json!({
            "sessionId": "session-1", "pluginName": "Demo",
            "permissionName": "设备信息", "permissionDesc": "查看设备", "canRemember": false
        });
        let request: ConfirmPermissionRequest = serde_json::from_value(args.clone()).unwrap();
        assert_eq!(serde_json::to_value(request).unwrap(), args);
        let fallback = ConfirmPermissionResult::default();
        assert!(!fallback.supported && !fallback.granted && !fallback.remember);
        let denied: ConfirmPermissionResult = serde_json::from_value(serde_json::json!({
            "supported": true, "granted": false, "remember": false, "reason": "session_closed"
        }))
        .unwrap();
        assert_eq!(denied.reason.as_deref(), Some("session_closed"));
    }

    #[test]
    fn payload_256kib_boundary_enforced() {
        // 恰好 256 KiB 的合法 JSON 字符串（首尾引号占 2 字节，中间 262142 个 ASCII 'a'）
        let exact_body = format!("\"{}\"", "a".repeat(MAX_PAYLOAD_BYTES - 2));
        assert_eq!(exact_body.len(), MAX_PAYLOAD_BYTES);
        assert!(validate_json_payload(&exact_body).is_ok());

        // 超出 1 字节必须被拒绝
        let over_body = format!("\"{}\"", "a".repeat(MAX_PAYLOAD_BYTES - 1));
        assert_eq!(over_body.len(), MAX_PAYLOAD_BYTES + 1);
        assert!(matches!(
            validate_json_payload(&over_body),
            Err(Error::PayloadTooLarge { actual, max })
                if actual == MAX_PAYLOAD_BYTES + 1 && max == MAX_PAYLOAD_BYTES
        ));

        // 多字节 UTF-8 按字节数而非字符数校验（100_000 个汉字 = 300_000 B > 256 KiB）
        let utf8_over = format!("\"{}\"", "界".repeat(100_000));
        assert!(matches!(
            validate_json_payload(&utf8_over),
            Err(Error::PayloadTooLarge { .. })
        ));

        // 非法 JSON 必须被拒绝
        assert!(matches!(
            validate_json_payload("{not-json"),
            Err(Error::InvalidJsonPayload(_))
        ));
    }

    #[test]
    fn post_response_validates_json_and_size() {
        let valid = PostWebResponseRequest {
            session_id: "sess-1".into(),
            request_id: "req-1".into(),
            ok: true,
            payload: r#"{"pong":true}"#.into(),
        };
        assert!(valid.validate().is_ok());

        let invalid_json = PostWebResponseRequest {
            session_id: "sess-1".into(),
            request_id: "req-1".into(),
            ok: false,
            payload: "plain non-json text".into(),
        };
        assert!(matches!(
            invalid_json.validate(),
            Err(Error::InvalidJsonPayload(_))
        ));

        let too_large = PostWebResponseRequest {
            session_id: "sess-1".into(),
            request_id: "req-1".into(),
            ok: true,
            payload: format!("\"{}\"", "x".repeat(MAX_PAYLOAD_BYTES)),
        };
        assert!(matches!(
            too_large.validate(),
            Err(Error::PayloadTooLarge { .. })
        ));
    }

    #[test]
    fn title_truncated_to_120_unicode_chars() {
        let long_ascii = format!("  {}  ", "A".repeat(150));
        let truncated = truncate_title(&long_ascii);
        assert_eq!(truncated.chars().count(), MAX_TITLE_CHARS);
        assert_eq!(truncated, "A".repeat(120));

        // 中文多字节字符同样按 120 字符安全截断，不会产生非法 UTF-8
        let long_cjk = "盘".repeat(145);
        let truncated_cjk = truncate_title(&long_cjk);
        assert_eq!(truncated_cjk.chars().count(), 120);
        assert_eq!(truncated_cjk, "盘".repeat(120));

        let req = OpenPluginWebViewRequest {
            session_id: "sess-1".into(),
            plugin_id: "demo.plugin".into(),
            generation: 1,
            html: "<html><body>ok</body></html>".into(),
            title: format!("  {}  ", "标".repeat(135)),
            theme: None,
            safe_area: SafeAreaInsets {
                top: 44.0,
                right: 0.0,
                bottom: 34.0,
                left: 0.0,
            },
        };
        let normalized = req.validate_and_normalize().expect("valid open request");
        assert_eq!(normalized.title.chars().count(), 120);
    }

    #[test]
    fn csp_and_safe_area_and_events_serialization() {
        // 核验 CSP 包含安全红线与合法能力放行
        assert!(PLUGIN_CSP.contains("connect-src 'none'"));
        assert!(PLUGIN_CSP.contains("frame-src 'none'"));
        assert!(PLUGIN_CSP.contains("object-src 'none'"));
        assert!(PLUGIN_CSP.contains("'wasm-unsafe-eval'"));
        assert!(PLUGIN_CSP.contains("'unsafe-inline'"));
        assert!(PLUGIN_CSP.contains("blob:"));
        assert!(PLUGIN_CSP.contains("data:"));

        // SafeAreaInsets 序列化与非法值拦截
        let insets = SafeAreaInsets {
            top: 48.5,
            right: 0.0,
            bottom: 34.0,
            left: 16.0,
        };
        assert!(insets.validate().is_ok());
        let json = serde_json::to_string(&insets).unwrap();
        let parsed: SafeAreaInsets = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, insets);

        let negative = SafeAreaInsets {
            top: -1.0,
            ..Default::default()
        };
        assert!(negative.validate().is_err());

        let nan_insets = SafeAreaInsets {
            left: f64::NAN,
            ..Default::default()
        };
        assert!(nan_insets.validate().is_err());

        // safe-area / back-progress / back / host-event 归一化与边界检查
        let sa_evt = PostWebEventRequest {
            session_id: "sess-1".into(),
            event_type: "safe-area".into(),
            payload: r#"{"top":56,"right":0,"bottom":24,"left":0}"#.into(),
        }
        .validate_and_normalize()
        .unwrap();
        let sa_val: serde_json::Value = serde_json::from_str(&sa_evt.payload).unwrap();
        assert_eq!(sa_val["insets"]["top"], 56.0);
        assert_eq!(sa_val["insets"]["bottom"], 24.0);

        let bp_ok = PostWebEventRequest {
            session_id: "sess-1".into(),
            event_type: "back-progress".into(),
            payload: "0.65".into(),
        }
        .validate_and_normalize()
        .unwrap();
        let bp_val: serde_json::Value = serde_json::from_str(&bp_ok.payload).unwrap();
        assert_eq!(bp_val["progress"], 0.65);

        assert!(PostWebEventRequest {
            session_id: "sess-1".into(),
            event_type: "back-progress".into(),
            payload: "1.5".into(),
        }
        .validate_and_normalize()
        .is_err());

        let back_evt = PostWebEventRequest {
            session_id: "sess-1".into(),
            event_type: "back".into(),
            payload: "null".into(),
        }
        .validate_and_normalize()
        .unwrap();
        assert_eq!(back_evt.event_type, "navigate-back");

        let host_evt = PostWebEventRequest {
            session_id: "sess-1".into(),
            event_type: "host-event".into(),
            payload: r#"{"topic":"echo.received","payload":{"hello":"world"}}"#.into(),
        }
        .validate_and_normalize()
        .unwrap();
        let host_val: serde_json::Value = serde_json::from_str(&host_evt.payload).unwrap();
        assert_eq!(host_val["topic"], "echo.received");
        assert_eq!(host_val["payload"], r#"{"hello":"world"}"#);

        // RpcRequestEvent / LifecycleEvent camelCase 字段对齐
        let rpc_evt = RpcRequestEvent {
            session_id: "s1".into(),
            plugin_id: "p1".into(),
            generation: 3,
            request_id: "r1".into(),
            method: "ping".into(),
            payload: "null".into(),
        };
        let rpc_json = serde_json::to_value(&rpc_evt).unwrap();
        assert_eq!(rpc_json["sessionId"], "s1");
        assert_eq!(rpc_json["pluginId"], "p1");
        assert_eq!(rpc_json["generation"], 3);
        assert_eq!(rpc_json["requestId"], "r1");
        assert_eq!(rpc_json["method"], "ping");
        assert_eq!(rpc_json["payload"], "null");

        let lc_evt = LifecycleEvent {
            session_id: "s1".into(),
            plugin_id: "p1".into(),
            generation: 3,
            event: "ready".into(),
            detail: None,
        };
        let lc_json = serde_json::to_value(&lc_evt).unwrap();
        assert_eq!(lc_json["sessionId"], "s1");
        assert_eq!(lc_json["pluginId"], "p1");
        assert_eq!(lc_json["event"], "ready");
        assert!(lc_json.get("detail").is_none());
    }

    #[test]
    fn security_probe_html_contains_all_required_checks() {
        assert!(!SECURITY_PROBE_HTML.is_empty());
        assert!(SECURITY_PROBE_HTML.contains("__TAURI__"));
        assert!(SECURITY_PROBE_HTML.contains("__TAURI_INTERNALS__"));
        assert!(SECURITY_PROBE_HTML.contains("window.ipc"));
        assert!(SECURITY_PROBE_HTML.contains("https://api.hobjl-shop.top/"));
        assert!(SECURITY_PROBE_HTML.contains("file:///etc/hosts"));
        assert!(SECURITY_PROBE_HTML.contains("window.open"));
        assert!(SECURITY_PROBE_HTML.contains("location.href"));
        assert!(SECURITY_PROBE_HTML.contains("WebAssembly.instantiate"));
        assert!(SECURITY_PROBE_HTML.contains("URL.createObjectURL"));
        assert!(SECURITY_PROBE_HTML.contains("getContext(\"2d\")"));
        assert!(SECURITY_PROBE_HTML.contains("__ASTROBOX_WEB_SESSION__"));
        assert!(SECURITY_PROBE_HTML.contains("probe_result"));
        assert!(SECURITY_PROBE_HTML.contains("\"ping\""));
    }

    fn make_temp_test_dir(tag: &str) -> std::path::PathBuf {
        let unique = format!(
            "pluginwebview_test_{}_{}_{}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn stage_abp_rejects_empty_and_over_128mib_and_content_uri_on_desktop() {
        let dir = make_temp_test_dir("stage_limits");

        // 1. 空文件（0 字节）必须被拒绝
        let empty_file = dir.join("empty.abp");
        std::fs::write(&empty_file, b"").unwrap();
        assert!(matches!(
            staging::stage_desktop_abp_uri(&empty_file.to_string_lossy()),
            Err(Error::EmptyFile)
        ));

        // 2. 合法非空文件（普通路径 & file:// URI）通过，且 temporary = false
        let valid_file = dir.join("demo plugin.abp");
        std::fs::write(&valid_file, b"PK\x03\x04demo").unwrap();
        let staged = staging::stage_desktop_abp_uri(&valid_file.to_string_lossy()).unwrap();
        assert_eq!(staged.file_name, "demo plugin.abp");
        assert_eq!(staged.size, 8);
        assert!(!staged.temporary);

        let file_uri = tauri::Url::from_file_path(&valid_file).unwrap().to_string();
        let staged_uri = staging::stage_desktop_abp_uri(&file_uri).unwrap();
        assert_eq!(staged_uri.file_name, "demo plugin.abp");
        assert_eq!(staged_uri.size, 8);
        assert!(!staged_uri.temporary);

        // 3. 超过 128 MiB 硬上限（使用稀疏文件快速设置长度，不占用实际磁盘空间）必须被拒绝
        let oversized = dir.join("too_big.abp");
        {
            let f = std::fs::File::create(&oversized).unwrap();
            f.set_len(MAX_ABP_FILE_BYTES + 1).unwrap();
        }
        assert!(matches!(
            staging::stage_desktop_abp_uri(&oversized.to_string_lossy()),
            Err(Error::FileTooLarge { actual, max })
                if actual == MAX_ABP_FILE_BYTES + 1 && max == MAX_ABP_FILE_BYTES
        ));

        // 4. 恰好等于 128 MiB 允许通过
        let exact_limit = dir.join("exact_128m.abp");
        {
            let f = std::fs::File::create(&exact_limit).unwrap();
            f.set_len(MAX_ABP_FILE_BYTES).unwrap();
        }
        let exact_staged = staging::stage_desktop_abp_uri(&exact_limit.to_string_lossy()).unwrap();
        assert_eq!(exact_staged.size, MAX_ABP_FILE_BYTES);
        assert!(!exact_staged.temporary);

        // 5. Desktop 端 content:// URI 返回明确不支持错误
        assert!(matches!(
            staging::stage_desktop_abp_uri("content://com.android.externalstorage.documents/document/1"),
            Err(Error::UnsupportedUri(_))
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cleanup_staged_abp_enforces_staging_boundary_and_rejects_traversal() {
        let root = make_temp_test_dir("cleanup_boundary");
        let staging_dir = root.join(ABP_STAGING_DIR_NAME);
        let sibling_dir = root.join(format!("{ABP_STAGING_DIR_NAME}-evil"));
        std::fs::create_dir_all(&staging_dir).unwrap();
        std::fs::create_dir_all(&sibling_dir).unwrap();

        let inside_file = staging_dir.join("11111111-2222-3333-4444-555555555555.abp");
        let outside_file = root.join("important.abp");
        let sibling_file = sibling_dir.join("trap.abp");
        std::fs::write(&inside_file, b"temp").unwrap();
        std::fs::write(&outside_file, b"keep-me").unwrap();
        std::fs::write(&sibling_file, b"keep-sibling").unwrap();

        // 1. 路径穿越（staging_dir/../important.abp）必须拒绝且原文件完好
        let traversal = staging_dir.join("..").join("important.abp");
        assert!(matches!(
            staging::cleanup_staged_abp_in_dir(&staging_dir, &traversal),
            Err(Error::PathOutsideStaging(_))
        ));
        assert!(outside_file.exists());

        // 2. 目录外直接绝对路径必须拒绝且原文件完好
        assert!(matches!(
            staging::cleanup_staged_abp_in_dir(&staging_dir, &outside_file),
            Err(Error::PathOutsideStaging(_))
        ));
        assert!(outside_file.exists());

        // 3. 前缀相似兄弟目录（plugin-import-staging-evil）必须拒绝
        assert!(matches!(
            staging::cleanup_staged_abp_in_dir(&staging_dir, &sibling_file),
            Err(Error::PathOutsideStaging(_))
        ));
        assert!(sibling_file.exists());

        // 4. 删除 staging 目录本身必须拒绝
        assert!(matches!(
            staging::cleanup_staged_abp_in_dir(&staging_dir, &staging_dir),
            Err(Error::PathOutsideStaging(_))
        ));
        assert!(staging_dir.exists());

        // 5. 合法暂存目录内文件可成功删除，且二次清理返回 removed: false
        let res1 = staging::cleanup_staged_abp_in_dir(&staging_dir, &inside_file).unwrap();
        assert_eq!(res1, CleanupStagedAbpResult { removed: true });
        assert!(!inside_file.exists());

        let res2 = staging::cleanup_staged_abp_in_dir(&staging_dir, &inside_file).unwrap();
        assert_eq!(res2, CleanupStagedAbpResult { removed: false });

        let _ = std::fs::remove_dir_all(&root);
    }
}
