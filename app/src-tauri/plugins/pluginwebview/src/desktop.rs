use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use tauri::plugin::PluginApi;
use tauri::{AppHandle, Manager, Runtime};

use crate::models::{
    CleanupStagedAbpRequest, CleanupStagedAbpResult, ClosePluginWebViewRequest,
    ConfirmPermissionRequest, ConfirmPermissionResult, Error, OpenPluginWebViewRequest,
    PluginWebViewStatus, PostWebEventRequest, PostWebResponseRequest, Result, StageAbpUriRequest,
    StagedAbpFile, UpdateSafeAreaRequest, ABP_STAGING_DIR_NAME, SECURITY_PROBE_HTML,
};

const DESKTOP_FALLBACK_MSG: &str =
    "Android isolated PluginWebView is not available on desktop; use desktop isolated window fallback";

pub struct PluginWebView<R: Runtime> {
    app: AppHandle<R>,
}

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> Result<PluginWebView<R>> {
    Ok(PluginWebView { app: app.clone() })
}

fn fallback_status(session_id: Option<String>) -> PluginWebViewStatus {
    PluginWebViewStatus {
        supported: false,
        active: false,
        platform: std::env::consts::OS.to_string(),
        session_id,
        message: Some(DESKTOP_FALLBACK_MSG.to_string()),
    }
}

impl<R: Runtime> PluginWebView<R> {
    fn staging_dir(&self) -> Result<PathBuf> {
        let base = self
            .app
            .path()
            .app_cache_dir()
            .map_err(|e| Error::Io(format!("failed to resolve app cache dir: {e}")))?;
        Ok(base.join(ABP_STAGING_DIR_NAME))
    }

    pub fn open(&self, request: OpenPluginWebViewRequest) -> Result<PluginWebViewStatus> {
        let req = request.validate_and_normalize()?;
        Ok(fallback_status(Some(req.session_id)))
    }

    pub fn close(&self, request: ClosePluginWebViewRequest) -> Result<PluginWebViewStatus> {
        request.validate()?;
        Ok(fallback_status(Some(request.session_id)))
    }

    pub fn post_response(&self, request: PostWebResponseRequest) -> Result<PluginWebViewStatus> {
        request.validate()?;
        Ok(fallback_status(Some(request.session_id)))
    }

    pub async fn confirm_permission(
        &self,
        _request: ConfirmPermissionRequest,
    ) -> Result<ConfirmPermissionResult> {
        Ok(ConfirmPermissionResult::default())
    }

    pub fn post_event(&self, request: PostWebEventRequest) -> Result<PluginWebViewStatus> {
        let req = request.validate_and_normalize()?;
        Ok(fallback_status(Some(req.session_id)))
    }

    pub fn update_safe_area(&self, request: UpdateSafeAreaRequest) -> Result<PluginWebViewStatus> {
        request.validate()?;
        Ok(fallback_status(Some(request.session_id)))
    }

    pub fn get_security_probe_html(&self) -> String {
        SECURITY_PROBE_HTML.to_string()
    }

    pub fn stage_abp_uri(&self, request: StageAbpUriRequest) -> Result<StagedAbpFile> {
        let req = request.validate_and_normalize()?;
        crate::staging::stage_desktop_abp_uri(&req.uri)
    }

    pub fn cleanup_staged_abp(
        &self,
        request: CleanupStagedAbpRequest,
    ) -> Result<CleanupStagedAbpResult> {
        let req = request.validate_and_normalize()?;
        let staging_dir = self.staging_dir()?;
        crate::staging::cleanup_staged_abp_in_dir(&staging_dir, Path::new(&req.path))
    }
}
