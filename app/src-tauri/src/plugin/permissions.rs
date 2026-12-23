use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::OnceLock;

const REGISTRY_JSON: &str = include_str!("../../../../shared/plugin-permissions.json");
pub const UNKNOWN_PERMISSION: &str = "unknown_permission";

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Approval {
    Rememberable,
    ScopedSessionOrOnce,
    AlwaysConfirm,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Risk {
    Normal,
    Sensitive,
    HighRisk,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct PermissionDefinition {
    pub raw_name: String,
    pub aliases: Vec<String>,
    pub wit_name: String,
    pub operation: String,
    pub approval: Approval,
    pub risk: Risk,
    pub name_zh: String,
    pub description_zh: String,
    pub api_levels: Vec<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub declared_as: Option<String>,
}

#[derive(Deserialize)]
struct Registry {
    permissions: Vec<PermissionDefinition>,
}

fn registry() -> &'static [PermissionDefinition] {
    static REGISTRY: OnceLock<Registry> = OnceLock::new();
    &REGISTRY
        .get_or_init(|| {
            serde_json::from_str(REGISTRY_JSON).expect("invalid embedded permission registry")
        })
        .permissions
}

pub fn resolve(name: &str) -> Option<&'static PermissionDefinition> {
    let name = name.trim();
    registry().iter().find(|entry| {
        entry.raw_name.eq_ignore_ascii_case(name)
            || entry
                .aliases
                .iter()
                .any(|alias| alias.eq_ignore_ascii_case(name))
    })
}

pub fn declared(permissions: &[String], required: &str) -> bool {
    resolve(required).is_some_and(|entry| {
        let declaration = entry.declared_as.as_ref().unwrap_or(&entry.raw_name);
        permissions.iter().any(|permission| {
            permission.trim().eq_ignore_ascii_case(declaration)
                || entry
                    .aliases
                    .iter()
                    .any(|alias| permission.trim().eq_ignore_ascii_case(alias))
        })
    })
}

pub fn supported_definitions(
    permissions: &[String],
    api_level: u32,
    installs_extensions: bool,
) -> Vec<&'static PermissionDefinition> {
    registry()
        .iter()
        .filter(|entry| {
            entry.api_levels.contains(&api_level)
                && (declared(permissions, &entry.raw_name)
                    || (installs_extensions && entry.raw_name == "install_extensions"))
        })
        .collect()
}

pub fn operation(name: &str, params: &Value) -> Option<&'static PermissionDefinition> {
    let name = if name == "queue" {
        match params.get("resourceType").and_then(Value::as_str) {
            Some("firmware") => "queue.firmware",
            Some("canopus") => "queue.canopus",
            _ => name,
        }
    } else {
        name
    };
    resolve(name)
}

pub fn normalize_device_scope(device: &str) -> Option<String> {
    let device = device.trim();
    (!device.is_empty() && device.len() <= 256 && !device.chars().any(char::is_control))
        .then(|| crate::plugin::normalize_device_addr(device).to_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn legacy_aliases_preserve_the_exact_operation() {
        assert_eq!(
            resolve(" GET_THIRDPARTY_APP_LIST ").unwrap().raw_name,
            "thirdpartyapp"
        );
        assert!(declared(&["clipboard".into()], "clipboard.read"));
        assert!(declared(&["clipboard".into()], "clipboard.write"));
        assert!(!declared(&["clipboard.write".into()], "clipboard.read"));
        assert!(declared(&["transport".into()], "request"));
        assert!(declared(&["transport".into()], "register_transport_recv"));
        assert_eq!(
            resolve("socket.tcp.listen").unwrap().wit_name,
            "socket.tcp.listen"
        );
    }

    #[test]
    fn unknown_permissions_are_denied_and_queue_writes_require_confirmation() {
        assert!(resolve("socket.listen").is_none());
        assert!(!declared(
            &["unknown-permission".into()],
            "unknown-permission"
        ));
        assert_eq!(
            operation("queue", &json!({"resourceType":"firmware"}))
                .unwrap()
                .approval,
            Approval::AlwaysConfirm
        );
        assert_eq!(
            operation("queue", &json!({"resourceType":"canopus"}))
                .unwrap()
                .risk,
            Risk::HighRisk
        );
    }
}
