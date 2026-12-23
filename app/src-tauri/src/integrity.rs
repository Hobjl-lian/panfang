//! Local resource preflight, not remote attestation. Never gate startup or support.
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter};

static APP: OnceLock<AppHandle> = OnceLock::new();

pub(crate) fn register(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

pub(crate) fn request_upgrade() {
    if let Some(app) = APP.get() {
        let _ = app.emit("panfang-upgrade-required", ());
    }
}

// Public release certificate fingerprint. Only the single current signer is valid.
#[cfg(any(target_os = "android", test))]
const OFFICIAL_SIGNER: &str = "84d2291dd43665cf4498ba885c1807aa733f3232168b21cda019adf912e2e73f";
#[cfg(any(target_os = "android", test))]
const UNAVAILABLE: &str = "暂时无法核实盘坊安装信息，请稍后重试";

#[cfg(any(target_os = "android", test))]
fn verify(
    package: &str,
    version: &str,
    signers: &[String],
    debug_observed: bool,
) -> Result<bool, String> {
    if package.is_empty() || version.is_empty() || signers.is_empty() {
        return Err(UNAVAILABLE.into());
    }
    if package != "com.wristry.app"
        || version != env!("CARGO_PKG_VERSION")
        || !matches!(signers, [signer] if signer == OFFICIAL_SIGNER)
    {
        return Err("盘坊安装信息与官方版本不符，请从官方夸克分享重新下载安装".into());
    }
    Ok(debug_observed)
}

/// Re-read the OS identity for every resource operation. A failed read never
/// poisons later requests. The returned flag is observational only.
#[cfg(target_os = "android")]
pub(crate) fn resource_check() -> Result<bool, String> {
    use tauri::Manager;
    let installer = APP
        .get()
        .and_then(|app| app.try_state::<apkinstaller::ApkInstaller<tauri::Wry>>())
        .ok_or(UNAVAILABLE)?;
    let info = installer.installed_identity()?;
    verify(
        &info.package_name,
        &info.version_name,
        &info.signers,
        info.debug_observed,
    )
}

#[cfg(not(target_os = "android"))]
pub(crate) fn resource_check() -> Result<bool, String> {
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    const NAME: &str = "com.wristry.app";
    const VERSION: &str = env!("CARGO_PKG_VERSION");

    #[test]
    fn debug_is_observed_and_failed_reads_can_recover() {
        assert_eq!(verify(NAME, VERSION, &[], false).unwrap_err(), UNAVAILABLE);
        for flag in [false, true] {
            assert_eq!(
                verify(NAME, VERSION, &[OFFICIAL_SIGNER.into()], flag),
                Ok(flag)
            );
        }
    }

    #[test]
    fn rejects_wrong_identity_and_additional_signers() {
        let signer = OFFICIAL_SIGNER.to_owned();
        assert!(verify("other.app", VERSION, &[signer.clone()], false).is_err());
        assert!(verify(NAME, "other", &[signer.clone()], false).is_err());
        assert!(verify(NAME, VERSION, &["other".into()], false).is_err());
        assert!(verify(NAME, VERSION, &[signer, "other".into()], false).is_err());
    }
}
