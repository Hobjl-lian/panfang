use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::plugin::{PluginApi, PluginHandle};
use tauri::{AppHandle, Emitter, Runtime};

use crate::models::{
    is_valid_method_or_topic, truncate_title, validate_payload_size, CleanupStagedAbpRequest,
    CleanupStagedAbpResult, ClosePluginWebViewRequest, ConfirmPermissionRequest,
    ConfirmPermissionResult, Error, LifecycleEvent, OpenPluginWebViewRequest, PluginWebViewStatus,
    PostWebEventRequest, PostWebResponseRequest, Result, RpcRequestEvent, SafeAreaInsets,
    StageAbpUriRequest, StagedAbpFile, UpdateSafeAreaRequest, EVENT_LIFECYCLE, EVENT_RPC_REQUEST,
    MAX_CONCURRENT_RPC, SECURITY_PROBE_HTML,
};

#[derive(Debug, Clone)]
struct ActiveSession {
    session_id: String,
    plugin_id: String,
    generation: u64,
    in_flight: HashSet<String>,
}

/// Kotlin 原生侧通过 `Channel` 回传的事件封包。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeWebViewEvent {
    /// "rpc-request" | "lifecycle"
    kind: String,
    session_id: String,
    plugin_id: String,
    generation: u64,
    #[serde(default)]
    request_id: String,
    #[serde(default)]
    method: String,
    #[serde(default)]
    payload: String,
    #[serde(default)]
    event: String,
    #[serde(default)]
    detail: Option<serde_json::Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenNativeArgs {
    session_id: String,
    plugin_id: String,
    generation: u64,
    html: String,
    title: String,
    theme: Option<String>,
    safe_area: SafeAreaInsets,
    on_event: Channel<NativeWebViewEvent>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CloseNativeArgs {
    session_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PostResponseNativeArgs {
    session_id: String,
    request_id: String,
    ok: bool,
    payload: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PostEventNativeArgs {
    session_id: String,
    event_type: String,
    payload: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateSafeAreaNativeArgs {
    session_id: String,
    theme: Option<String>,
    safe_area: SafeAreaInsets,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StageAbpUriNativeArgs {
    uri: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CleanupStagedAbpNativeArgs {
    path: String,
}

pub struct PluginWebView<R: Runtime> {
    handle: PluginHandle<R>,
    app: AppHandle<R>,
    active: Arc<Mutex<Option<ActiveSession>>>,
}

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> Result<PluginWebView<R>> {
    let handle = api
        .register_android_plugin("com.wristry.pluginwebview", "PluginWebViewPlugin")
        .map_err(|e| Error::MobilePlugin(e.to_string()))?;

    Ok(PluginWebView {
        handle,
        app: app.clone(),
        active: Arc::new(Mutex::new(None)),
    })
}

impl<R: Runtime> PluginWebView<R> {
    pub fn open(&self, request: OpenPluginWebViewRequest) -> Result<PluginWebViewStatus> {
        let req = request.validate_and_normalize()?;

        let expected_session = req.session_id.clone();
        let expected_plugin = req.plugin_id.clone();
        let expected_gen = req.generation;

        {
            let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
            *guard = Some(ActiveSession {
                session_id: expected_session.clone(),
                plugin_id: expected_plugin.clone(),
                generation: expected_gen,
                in_flight: HashSet::new(),
            });
        }

        let app = self.app.clone();
        let active = Arc::clone(&self.active);

        let on_event = Channel::new(move |raw| {
            let msg: NativeWebViewEvent = match raw.deserialize() {
                Ok(m) => m,
                Err(_) => return Ok(()),
            };

            match msg.kind.as_str() {
                "rpc-request" => {
                    if !is_valid_method_or_topic(&msg.method)
                        || msg.request_id.is_empty()
                        || msg.request_id.len() > 128
                        || validate_payload_size(&msg.payload).is_err()
                    {
                        return Ok(());
                    }

                    let accepted = {
                        let mut guard = active.lock().unwrap_or_else(|e| e.into_inner());
                        match guard.as_mut() {
                            Some(cur)
                                if cur.session_id == msg.session_id
                                    && cur.plugin_id == msg.plugin_id
                                    && cur.generation == msg.generation
                                    && cur.in_flight.len() < MAX_CONCURRENT_RPC =>
                            {
                                cur.in_flight.insert(msg.request_id.clone())
                            }
                            _ => false,
                        }
                    };

                    if !accepted {
                        return Ok(());
                    }

                    let _ = app.emit(
                        EVENT_RPC_REQUEST,
                        RpcRequestEvent {
                            session_id: msg.session_id,
                            plugin_id: msg.plugin_id,
                            generation: msg.generation,
                            request_id: msg.request_id,
                            method: msg.method,
                            payload: msg.payload,
                        },
                    );
                }
                "lifecycle" => {
                    let mut detail = msg.detail;
                    if msg.event == "navigation-state" {
                        if let Some(serde_json::Value::Object(ref mut map)) = detail {
                            if let Some(serde_json::Value::String(t)) = map.get("title") {
                                let truncated = truncate_title(t);
                                map.insert(
                                    "title".to_string(),
                                    serde_json::Value::String(truncated),
                                );
                            }
                        }
                    }

                    if msg.event == "closed" {
                        let mut guard = active.lock().unwrap_or_else(|e| e.into_inner());
                        if let Some(cur) = guard.as_ref() {
                            if cur.session_id == msg.session_id && cur.generation == msg.generation
                            {
                                *guard = None;
                            }
                        }
                    }

                    let _ = app.emit(
                        EVENT_LIFECYCLE,
                        LifecycleEvent {
                            session_id: msg.session_id,
                            plugin_id: msg.plugin_id,
                            generation: msg.generation,
                            event: msg.event,
                            detail,
                        },
                    );
                }
                _ => {}
            }

            Ok(())
        });

        let native_res = self
            .handle
            .run_mobile_plugin::<()>(
                "open",
                OpenNativeArgs {
                    session_id: req.session_id.clone(),
                    plugin_id: req.plugin_id,
                    generation: req.generation,
                    html: req.html,
                    title: req.title,
                    theme: req.theme,
                    safe_area: req.safe_area,
                    on_event,
                },
            )
            .map_err(|e| {
                let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(cur) = guard.as_ref() {
                    if cur.session_id == expected_session && cur.generation == expected_gen {
                        *guard = None;
                    }
                }
                Error::MobilePlugin(e.to_string())
            });

        native_res?;

        Ok(PluginWebViewStatus {
            supported: true,
            active: true,
            platform: "android".to_string(),
            session_id: Some(req.session_id),
            message: None,
        })
    }

    pub fn close(&self, request: ClosePluginWebViewRequest) -> Result<PluginWebViewStatus> {
        request.validate()?;
        {
            let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(cur) = guard.as_ref() {
                if cur.session_id == request.session_id {
                    *guard = None;
                }
            }
        }
        self.handle
            .run_mobile_plugin::<()>(
                "close",
                CloseNativeArgs {
                    session_id: request.session_id.clone(),
                },
            )
            .map_err(|e| Error::MobilePlugin(e.to_string()))?;

        Ok(PluginWebViewStatus {
            supported: true,
            active: false,
            platform: "android".to_string(),
            session_id: Some(request.session_id),
            message: None,
        })
    }

    pub fn post_response(&self, request: PostWebResponseRequest) -> Result<PluginWebViewStatus> {
        request.validate()?;
        {
            let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
            match guard.as_mut() {
                Some(cur) if cur.session_id == request.session_id => {
                    cur.in_flight.remove(&request.request_id);
                }
                _ => {
                    return Err(Error::SessionNotFound(request.session_id));
                }
            }
        }

        self.handle
            .run_mobile_plugin::<()>(
                "postResponse",
                PostResponseNativeArgs {
                    session_id: request.session_id.clone(),
                    request_id: request.request_id,
                    ok: request.ok,
                    payload: request.payload,
                },
            )
            .map_err(|e| Error::MobilePlugin(e.to_string()))?;

        Ok(PluginWebViewStatus {
            supported: true,
            active: true,
            platform: "android".to_string(),
            session_id: Some(request.session_id),
            message: None,
        })
    }

    // 仅供宿主内部调用，不注册为网页可调用的插件命令。
    // 调用方在独立阻塞任务里等待完整回执，不能在 UI 线程调用。
    pub fn show_host_confirmation(&self, id: &str, active: bool) -> Result<()> {
        self.handle.run_mobile_plugin(
            "showHostConfirmation", serde_json::json!({ "requestId": id, "active": active }),
        ).map_err(|_| Error::MobilePlugin("无法切换到盘坊确认窗口".into()))
    }

    pub async fn confirm_permission(
        &self,
        request: ConfirmPermissionRequest,
    ) -> Result<ConfirmPermissionResult> {
        {
            let guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
            if !matches!(guard.as_ref(), Some(cur) if cur.session_id == request.session_id) {
                return Err(Error::SessionNotFound(request.session_id));
            }
        }
        self.handle
            .run_mobile_plugin_async("confirmPermission", request)
            .await
            .map_err(|e| Error::MobilePlugin(e.to_string()))
    }

    pub fn post_event(&self, request: PostWebEventRequest) -> Result<PluginWebViewStatus> {
        let req = request.validate_and_normalize()?;
        {
            let guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
            if !matches!(guard.as_ref(), Some(cur) if cur.session_id == req.session_id) {
                return Err(Error::SessionNotFound(req.session_id));
            }
        }

        self.handle
            .run_mobile_plugin::<()>(
                "postEvent",
                PostEventNativeArgs {
                    session_id: req.session_id.clone(),
                    event_type: req.event_type,
                    payload: req.payload,
                },
            )
            .map_err(|e| Error::MobilePlugin(e.to_string()))?;

        Ok(PluginWebViewStatus {
            supported: true,
            active: true,
            platform: "android".to_string(),
            session_id: Some(req.session_id),
            message: None,
        })
    }

    pub fn update_safe_area(&self, request: UpdateSafeAreaRequest) -> Result<PluginWebViewStatus> {
        request.validate()?;
        {
            let guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
            if !matches!(guard.as_ref(), Some(cur) if cur.session_id == request.session_id) {
                return Err(Error::SessionNotFound(request.session_id));
            }
        }

        self.handle
            .run_mobile_plugin::<()>(
                "updateSafeArea",
                UpdateSafeAreaNativeArgs {
                    session_id: request.session_id.clone(),
                    theme: request.theme,
                    safe_area: request.safe_area,
                },
            )
            .map_err(|e| Error::MobilePlugin(e.to_string()))?;

        Ok(PluginWebViewStatus {
            supported: true,
            active: true,
            platform: "android".to_string(),
            session_id: Some(request.session_id),
            message: None,
        })
    }

    pub fn get_security_probe_html(&self) -> String {
        SECURITY_PROBE_HTML.to_string()
    }

    pub fn stage_abp_uri(&self, request: StageAbpUriRequest) -> Result<StagedAbpFile> {
        let req = request.validate_and_normalize()?;
        self.handle
            .run_mobile_plugin::<StagedAbpFile>(
                "stageAbpUri",
                StageAbpUriNativeArgs { uri: req.uri },
            )
            .map_err(|e| Error::MobilePlugin(e.to_string()))
    }

    pub fn cleanup_staged_abp(
        &self,
        request: CleanupStagedAbpRequest,
    ) -> Result<CleanupStagedAbpResult> {
        let req = request.validate_and_normalize()?;
        self.handle
            .run_mobile_plugin::<CleanupStagedAbpResult>(
                "cleanupStagedAbp",
                CleanupStagedAbpNativeArgs { path: req.path },
            )
            .map_err(|e| Error::MobilePlugin(e.to_string()))
    }
}
