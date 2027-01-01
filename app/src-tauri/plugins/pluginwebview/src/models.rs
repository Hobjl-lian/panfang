use serde::{Deserialize, Serialize};

/// 协议版本号（严格对齐 `@astrobox/plugin-v5` 的 `astroboxWeb: 5`）。
pub const ASTROBOX_WEB_PROTOCOL_VERSION: u8 = 5;

/// 单条 Web RPC / 事件 payload 最大 UTF-8 字节数（256 KiB）。
pub const MAX_PAYLOAD_BYTES: usize = 256 * 1024;

/// API 5 `web_entry` HTML 最大 UTF-8 字节数（8 MiB，与 SDK v5 规约一致）。
pub const MAX_HTML_BYTES: usize = 8 * 1024 * 1024;

/// `navigation-state.title` 与页面标题最大字符数（120 字符）。
pub const MAX_TITLE_CHARS: usize = 120;

/// 单会话并发在途 RPC 上限。
pub const MAX_CONCURRENT_RPC: usize = 8;

/// `.abp` 插件包最大字节数（128 MiB，与 lifecycle.rs MAX_PACKAGE_BYTES 严格对齐）。
pub const MAX_ABP_FILE_BYTES: u64 = 128 * 1024 * 1024;

/// 暂存目录名（位于应用私有 cacheDir 下）。
pub const ABP_STAGING_DIR_NAME: &str = "plugin-import-staging";

/// 隔离容器内存虚拟源。
pub const VIRTUAL_ORIGIN: &str = "https://plugin.wristry.local";
pub const VIRTUAL_HOST_URL: &str = "https://plugin.wristry.local/__host__.html";
pub const VIRTUAL_PLUGIN_URL: &str = "https://plugin.wristry.local/index.html";

/// 插件文档响应头 CSP：放行插件内联脚本/样式、Wasm、Blob、Data，严禁外联与内嵌框架。
pub const PLUGIN_CSP: &str = "default-src 'self' 'unsafe-inline' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: data:; style-src 'self' 'unsafe-inline' blob: data:; img-src 'self' blob: data:; font-src 'self' blob: data:; media-src 'self' blob: data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';";

/// 外层宿主页响应头 CSP：只允许挂载同虚拟源沙盒 iframe，禁止外联与外部资源。
pub const HOST_SHELL_CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src https://plugin.wristry.local; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';";

/// 向 Tauri App 广播的事件名。
pub const EVENT_RPC_REQUEST: &str = "pluginwebview://rpc-request";
pub const EVENT_LIFECYCLE: &str = "pluginwebview://lifecycle";

/// 内嵌的 Phase 0B 安全攻防验证页面 HTML。
pub const SECURITY_PROBE_HTML: &str = include_str!("probe.html");

/// 插件错误类型。
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("invalid argument: {0}")]
    InvalidArgument(String),

    #[error("payload exceeds maximum size ({actual} bytes > {max} bytes)")]
    PayloadTooLarge { actual: usize, max: usize },

    #[error("invalid UTF-8 JSON payload: {0}")]
    InvalidJsonPayload(String),

    #[error("session not found or mismatched: {0}")]
    SessionNotFound(String),

    #[error("abp file exceeds maximum size ({actual} bytes > {max} bytes)")]
    FileTooLarge { actual: u64, max: u64 },

    #[error("abp file is empty (0 bytes)")]
    EmptyFile,

    #[error("unsupported URI: {0}")]
    UnsupportedUri(String),

    #[error("refused to access path outside staging directory: {0}")]
    PathOutsideStaging(String),

    #[error("file I/O error: {0}")]
    Io(String),

    #[error("mobile plugin error: {0}")]
    MobilePlugin(String),
}

impl Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// 页面安全区边距（单位 px，四边均须为非负有限浮点数）。
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeAreaInsets {
    #[serde(default)]
    pub top: f64,
    #[serde(default)]
    pub right: f64,
    #[serde(default)]
    pub bottom: f64,
    #[serde(default)]
    pub left: f64,
}

impl SafeAreaInsets {
    pub fn validate(&self) -> Result<()> {
        for (name, val) in [
            ("top", self.top),
            ("right", self.right),
            ("bottom", self.bottom),
            ("left", self.left),
        ] {
            if !val.is_finite() || val < 0.0 {
                return Err(Error::InvalidArgument(format!(
                    "safe_area.{name} must be a finite non-negative number, got {val}"
                )));
            }
        }
        Ok(())
    }
}

/// 打开独立隔离 WebView 的请求参数。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPluginWebViewRequest {
    #[serde(alias = "session_id")]
    pub session_id: String,
    #[serde(alias = "plugin_id")]
    pub plugin_id: String,
    pub generation: u64,
    pub html: String,
    #[serde(default)]
    pub title: String,
    pub theme: Option<String>,
    #[serde(default, alias = "safe_area")]
    pub safe_area: SafeAreaInsets,
}

impl OpenPluginWebViewRequest {
    pub fn validate_and_normalize(mut self) -> Result<Self> {
        validate_identifier(&self.session_id, "session_id")?;
        validate_identifier(&self.plugin_id, "plugin_id")?;
        if self.html.trim().is_empty() {
            return Err(Error::InvalidArgument("html must not be empty".to_string()));
        }
        if self.html.len() > MAX_HTML_BYTES {
            return Err(Error::PayloadTooLarge {
                actual: self.html.len(),
                max: MAX_HTML_BYTES,
            });
        }
        self.safe_area.validate()?;
        self.title = truncate_title(&self.title);
        Ok(self)
    }
}

/// 关闭独立隔离 WebView 的请求参数。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosePluginWebViewRequest {
    #[serde(alias = "session_id")]
    pub session_id: String,
}

impl ClosePluginWebViewRequest {
    pub fn validate(&self) -> Result<()> {
        validate_identifier(&self.session_id, "session_id")
    }
}

/// 宿主向插件回传 RPC 响应的请求参数。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostWebResponseRequest {
    #[serde(alias = "session_id")]
    pub session_id: String,
    #[serde(alias = "request_id")]
    pub request_id: String,
    pub ok: bool,
    pub payload: String,
}

impl PostWebResponseRequest {
    pub fn validate(&self) -> Result<()> {
        validate_identifier(&self.session_id, "session_id")?;
        validate_identifier(&self.request_id, "request_id")?;
        validate_json_payload(&self.payload)?;
        Ok(())
    }
}

/// 宿主向容器推送事件的请求参数（host-close-state 和窗口返回指令只供原生容器消费）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostWebEventRequest {
    #[serde(alias = "session_id")]
    pub session_id: String,
    #[serde(alias = "event_type")]
    pub event_type: String,
    #[serde(default = "default_null_json")]
    pub payload: String,
}

fn default_null_json() -> String {
    "null".to_string()
}

/// `host-event` / `event` 的结构化内容。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostEventPayload {
    pub topic: String,
    pub payload: serde_json::Value,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfirmPermissionRequest {
    pub session_id: String,
    pub plugin_name: String,
    pub permission_name: String,
    pub permission_desc: String,
    pub can_remember: bool,
    /// 主窗口根据实际授权范围提供。旧版请求缺失时只提供已知安全的选项。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grant_scope: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub high_risk: Option<bool>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct ConfirmPermissionResult {
    pub supported: bool,
    pub granted: bool,
    pub remember: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl PostWebEventRequest {
    /// 校验事件类型与载荷合法性，并归一化载荷为标准 JSON 字符串。
    pub fn validate_and_normalize(mut self) -> Result<Self> {
        validate_identifier(&self.session_id, "session_id")?;

        match self.event_type.as_str() {
            "host-exit-ready" | "host-request-back" => {
                if self.payload != "null" {
                    return Err(Error::InvalidArgument("window control expects null".into()));
                }
            }
            "host-close-state" => {
                #[derive(Deserialize, Serialize)]
                #[serde(rename_all = "camelCase", deny_unknown_fields)]
                struct CloseState {
                    host_needs_close_confirmation: bool,
                }
                validate_payload_size(&self.payload)?;
                let state: CloseState = serde_json::from_str(&self.payload)
                    .map_err(|e| Error::InvalidArgument(format!("invalid host-close-state: {e}")))?;
                self.payload = serde_json::to_string(&state)
                    .map_err(|e| Error::InvalidJsonPayload(e.to_string()))?;
            }
            "safe-area" => {
                validate_json_payload(&self.payload)?;
                let parsed: serde_json::Value = serde_json::from_str(&self.payload)
                    .map_err(|e| Error::InvalidJsonPayload(e.to_string()))?;
                let insets_val = parsed.get("insets").unwrap_or(&parsed);
                let insets: SafeAreaInsets = serde_json::from_value(insets_val.clone())
                    .map_err(|e| Error::InvalidArgument(format!("invalid safe-area insets: {e}")))?;
                insets.validate()?;
                self.payload = serde_json::to_string(&serde_json::json!({ "insets": insets }))
                    .map_err(|e| Error::InvalidJsonPayload(e.to_string()))?;
                validate_payload_size(&self.payload)?;
            }
            "back-progress" => {
                validate_json_payload(&self.payload)?;
                let parsed: serde_json::Value = serde_json::from_str(&self.payload)
                    .map_err(|e| Error::InvalidJsonPayload(e.to_string()))?;
                let progress = if let Some(n) = parsed.as_f64() {
                    n
                } else if let Some(n) = parsed.get("progress").and_then(|v| v.as_f64()) {
                    n
                } else {
                    return Err(Error::InvalidArgument(
                        "back-progress payload must be a number or {\"progress\": number}"
                            .to_string(),
                    ));
                };
                let valid = validate_back_progress(progress)?;
                self.payload = serde_json::to_string(&serde_json::json!({ "progress": valid }))
                    .map_err(|e| Error::InvalidJsonPayload(e.to_string()))?;
                validate_payload_size(&self.payload)?;
            }
            "back" | "navigate-back" => {
                validate_json_payload(&self.payload)?;
                self.event_type = "navigate-back".to_string();
                self.payload = "null".to_string();
            }
            "host-event" | "event" => {
                // 外层 JSON 信封允许容纳 256 KiB 转义后的内层 JSON 字符串，真正的 256 KiB 硬上限对内层 payload 生效。
                let max_envelope = MAX_PAYLOAD_BYTES * 2 + 4096;
                if self.payload.len() > max_envelope {
                    return Err(Error::PayloadTooLarge {
                        actual: self.payload.len(),
                        max: max_envelope,
                    });
                }
                let parsed: HostEventPayload = serde_json::from_str(&self.payload).map_err(|e| {
                    Error::InvalidArgument(format!(
                        "host-event payload must be {{\"topic\": string, \"payload\": json}}: {e}"
                    ))
                })?;
                if !is_valid_method_or_topic(&parsed.topic) {
                    return Err(Error::InvalidArgument(format!(
                        "invalid event topic: {}",
                        parsed.topic
                    )));
                }
                let inner_payload_str = match parsed.payload {
                    serde_json::Value::String(s) => {
                        validate_json_payload(&s)?;
                        s
                    }
                    other => {
                        let serialized = serde_json::to_string(&other)
                            .map_err(|e| Error::InvalidJsonPayload(e.to_string()))?;
                        validate_payload_size(&serialized)?;
                        serialized
                    }
                };
                self.event_type = "host-event".to_string();
                self.payload = serde_json::to_string(&serde_json::json!({
                    "topic": parsed.topic,
                    "payload": inner_payload_str,
                }))
                .map_err(|e| Error::InvalidJsonPayload(e.to_string()))?;
            }
            other => {
                return Err(Error::InvalidArgument(format!(
                    "unsupported event_type: {other}"
                )));
            }
        }

        Ok(self)
    }
}

/// 更新安全区的请求参数。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSafeAreaRequest {
    #[serde(alias = "session_id")]
    pub session_id: String,
    pub theme: Option<String>,
    #[serde(alias = "safe_area")]
    pub safe_area: SafeAreaInsets,
}

impl UpdateSafeAreaRequest {
    pub fn validate(&self) -> Result<()> {
        validate_identifier(&self.session_id, "session_id")?;
        self.safe_area.validate()
    }
}

/// 将本地路径或 Android `content://` URI 暂存为可读 `.abp` 文件的请求参数。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageAbpUriRequest {
    pub uri: String,
}

impl StageAbpUriRequest {
    pub fn validate_and_normalize(mut self) -> Result<Self> {
        let trimmed = self.uri.trim();
        if trimmed.is_empty() {
            return Err(Error::InvalidArgument("uri must not be empty".to_string()));
        }
        if trimmed.chars().any(|c| c.is_control()) {
            return Err(Error::InvalidArgument(
                "uri must not contain control characters".to_string(),
            ));
        }
        self.uri = trimmed.to_string();
        Ok(self)
    }
}

/// 暂存完成后的 `.abp` 文件元数据。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedAbpFile {
    pub path: String,
    #[serde(alias = "file_name")]
    pub file_name: String,
    pub size: u64,
    pub temporary: bool,
}

/// 清理暂存 `.abp` 临时文件的请求参数。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupStagedAbpRequest {
    pub path: String,
}

impl CleanupStagedAbpRequest {
    pub fn validate_and_normalize(mut self) -> Result<Self> {
        let trimmed = self.path.trim();
        if trimmed.is_empty() {
            return Err(Error::InvalidArgument("path must not be empty".to_string()));
        }
        if trimmed.chars().any(|c| c.is_control()) {
            return Err(Error::InvalidArgument(
                "path must not contain control characters".to_string(),
            ));
        }
        self.path = trimmed.to_string();
        Ok(self)
    }
}

/// 清理暂存 `.abp` 临时文件的返回结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupStagedAbpResult {
    pub removed: bool,
}

/// 命令返回状态（Android 返回活跃态，Desktop 返回安全降级状态）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginWebViewStatus {
    pub supported: bool,
    pub active: bool,
    pub platform: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// 发射到 Tauri App 的 `pluginwebview://rpc-request` 事件。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcRequestEvent {
    pub session_id: String,
    pub plugin_id: String,
    pub generation: u64,
    pub request_id: String,
    pub method: String,
    pub payload: String,
}

/// 发射到 Tauri App 的 `pluginwebview://lifecycle` 事件。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LifecycleEvent {
    pub session_id: String,
    pub plugin_id: String,
    pub generation: u64,
    pub event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<serde_json::Value>,
}

/// 校验 session_id / plugin_id / request_id：非空、<=128 字节、无控制字符。
pub fn validate_identifier(value: &str, label: &str) -> Result<()> {
    if value.is_empty() || value.len() > 128 {
        return Err(Error::InvalidArgument(format!(
            "{label} must be 1..=128 bytes"
        )));
    }
    if value.chars().any(|c| c.is_control()) {
        return Err(Error::InvalidArgument(format!(
            "{label} must not contain control characters"
        )));
    }
    Ok(())
}

/// 严格对齐 `@astrobox/plugin-v5` 的 `METHOD_OR_TOPIC = /^[A-Za-z0-9._:-]{1,96}$/`。
pub fn is_valid_method_or_topic(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 96
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// 校验 UTF-8 字节长度 `<= 256 KiB`。
pub fn validate_payload_size(payload: &str) -> Result<()> {
    let actual = payload.len();
    if actual > MAX_PAYLOAD_BYTES {
        return Err(Error::PayloadTooLarge {
            actual,
            max: MAX_PAYLOAD_BYTES,
        });
    }
    Ok(())
}

/// 强校验 UTF-8 JSON 字符串且 `<= 256 KiB`。
pub fn validate_json_payload(payload: &str) -> Result<()> {
    validate_payload_size(payload)?;
    serde_json::from_str::<serde_json::Value>(payload)
        .map_err(|e| Error::InvalidJsonPayload(e.to_string()))?;
    Ok(())
}

/// 校验返回手势进度位于 `[0.0, 1.0]` 且为有限值。
pub fn validate_back_progress(progress: f64) -> Result<f64> {
    if !progress.is_finite() || !(0.0..=1.0).contains(&progress) {
        return Err(Error::InvalidArgument(format!(
            "back-progress must be within 0..=1, got {progress}"
        )));
    }
    Ok(progress)
}

/// 截断标题至 120 字符（先 trim，按 Unicode 字符截断，避免切坏多字节 UTF-8）。
pub fn truncate_title(title: &str) -> String {
    title.trim().chars().take(MAX_TITLE_CHARS).collect()
}
