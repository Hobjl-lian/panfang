use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

use crate::models::{
    CleanupStagedAbpResult, Error, Result, StagedAbpFile, MAX_ABP_FILE_BYTES,
};

/// 将桌面端传入的 `file://` URI 或本地文件路径解析为 `PathBuf`。
/// 显式拒绝 `content://` 与其他非本地文件协议。
pub fn resolve_desktop_abp_path(uri: &str) -> Result<PathBuf> {
    let trimmed = uri.trim();
    if trimmed.is_empty() {
        return Err(Error::InvalidArgument("uri must not be empty".to_string()));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(Error::InvalidArgument(
            "uri must not contain control characters".to_string(),
        ));
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("content://") || lower.starts_with("content:") {
        return Err(Error::UnsupportedUri(
            "content:// URI is only supported on Android".to_string(),
        ));
    }

    if lower.starts_with("file://") || lower.starts_with("file:") {
        let parsed = tauri::Url::parse(trimmed)
            .map_err(|e| Error::InvalidArgument(format!("invalid file URI: {e}")))?;
        if let Some(host) = parsed.host_str() {
            if !host.is_empty() && !host.eq_ignore_ascii_case("localhost") {
                return Err(Error::UnsupportedUri(format!(
                    "remote file URI host is not allowed: {host}"
                )));
            }
        }
        return parsed
            .to_file_path()
            .map_err(|_| Error::InvalidArgument(format!("cannot convert file URI to path: {trimmed}")));
    }

    if trimmed.contains("://") {
        return Err(Error::UnsupportedUri(format!(
            "unsupported URI scheme: {trimmed}"
        )));
    }

    Ok(PathBuf::from(trimmed))
}

/// 校验本地 `.abp` 路径为普通文件且 `0 < size <= 128 MiB`。
pub fn validate_local_abp_path(path: &Path) -> Result<StagedAbpFile> {
    let metadata = fs::symlink_metadata(path)
        .map_err(|e| Error::Io(format!("failed to stat {}: {e}", path.display())))?;

    if !metadata.is_file() {
        return Err(Error::InvalidArgument(format!(
            "selected path is not a regular file: {}",
            path.display()
        )));
    }

    let size = metadata.len();
    if size == 0 {
        return Err(Error::EmptyFile);
    }
    if size > MAX_ABP_FILE_BYTES {
        return Err(Error::FileTooLarge {
            actual: size,
            max: MAX_ABP_FILE_BYTES,
        });
    }

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .map(sanitize_file_name)
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "plugin.abp".to_string());

    Ok(StagedAbpFile {
        path: path.to_string_lossy().into_owned(),
        file_name,
        size,
        temporary: false,
    })
}

/// 桌面端暂存入口：解析 `file://` 或本地路径并校验大小上限，返回 `temporary = false`。
pub fn stage_desktop_abp_uri(uri: &str) -> Result<StagedAbpFile> {
    let path = resolve_desktop_abp_path(uri)?;
    validate_local_abp_path(&path)
}

/// 安全清理位于 `staging_dir` 内的临时文件：
/// - 规范化路径（`canonicalize`）并严格校验目标位于 `staging_dir` 内；
/// - 拒绝路径穿越（`..`）、符号链接、目录本身或任何目录外路径。
pub fn cleanup_staged_abp_in_dir(
    staging_dir: &Path,
    target_path: &Path,
) -> Result<CleanupStagedAbpResult> {
    let target_str = target_path.to_string_lossy();
    if target_str.trim().is_empty() || target_str.chars().any(|c| c.is_control()) {
        return Err(Error::InvalidArgument("invalid target path".to_string()));
    }

    // 显式拦截任意 `..` 路径穿越段，无论目标文件是否存在。
    if target_path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(Error::PathOutsideStaging(target_str.into_owned()));
    }

    let canonical_staging = match fs::canonicalize(staging_dir) {
        Ok(dir) => dir,
        Err(e) if e.kind() == ErrorKind::NotFound => {
            if target_path.starts_with(staging_dir) && target_path != staging_dir {
                return Ok(CleanupStagedAbpResult { removed: false });
            }
            return Err(Error::PathOutsideStaging(target_str.into_owned()));
        }
        Err(e) => {
            return Err(Error::Io(format!(
                "failed to canonicalize staging dir {}: {e}",
                staging_dir.display()
            )));
        }
    };

    let meta = match fs::symlink_metadata(target_path) {
        Ok(m) => m,
        Err(e) if e.kind() == ErrorKind::NotFound => {
            // 即使文件已不存在，也必须校验其父目录位于 staging_dir 内，拒绝外部探测路径。
            let parent = target_path
                .parent()
                .ok_or_else(|| Error::PathOutsideStaging(target_str.as_ref().to_string()))?;
            let canonical_parent = fs::canonicalize(parent)
                .map_err(|_| Error::PathOutsideStaging(target_str.as_ref().to_string()))?;
            if !canonical_parent.starts_with(&canonical_staging) {
                return Err(Error::PathOutsideStaging(target_str.into_owned()));
            }
            return Ok(CleanupStagedAbpResult { removed: false });
        }
        Err(e) => {
            return Err(Error::Io(format!(
                "failed to stat {}: {e}",
                target_path.display()
            )));
        }
    };

    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(Error::PathOutsideStaging(target_str.into_owned()));
    }

    let canonical_target = fs::canonicalize(target_path)
        .map_err(|e| Error::Io(format!("failed to canonicalize {}: {e}", target_path.display())))?;

    if !canonical_target.starts_with(&canonical_staging) || canonical_target == canonical_staging {
        return Err(Error::PathOutsideStaging(target_str.into_owned()));
    }

    fs::remove_file(&canonical_target).map_err(|e| {
        Error::Io(format!(
            "failed to remove staged file {}: {e}",
            canonical_target.display()
        ))
    })?;

    Ok(CleanupStagedAbpResult { removed: true })
}

fn sanitize_file_name(raw: &str) -> String {
    raw.trim()
        .chars()
        .filter(|c| !c.is_control() && *c != '/' && *c != '\\')
        .take(180)
        .collect()
}
