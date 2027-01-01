use super::permissions::{self, Approval, PermissionDefinition};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const FORMAT_VERSION: u32 = 1;
static NEXT_TEMP_FILE: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "device", rename_all = "snake_case")]
pub enum PermissionScope {
    #[default]
    Session,
    Scoped(String),
    Remembered,
}

impl PermissionScope {
    pub fn parse(scope: &str) -> Result<Self, String> {
        match scope {
            "session" => Ok(Self::Session),
            "remembered" => Ok(Self::Remembered),
            _ => scope
                .strip_prefix("scoped:")
                .and_then(permissions::normalize_device_scope)
                .map(Self::Scoped)
                .ok_or_else(|| {
                    "无效的权限范围，请使用 session、remembered 或 scoped:<设备地址>".into()
                }),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionGrant {
    pub permission: String,
    pub scope: PermissionScope,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PersistedState {
    version: u32,
    disabled_plugins: BTreeSet<String>,
    permissions: BTreeMap<String, Vec<PermissionGrant>>,
    kill_switch: BTreeSet<String>,
    #[serde(default)]
    remote_kill_switch: KillSwitchSnapshot,
    // Keep older digests across restarts until the corresponding owner supplies its digest.
    #[serde(default, rename = "package_sha256", skip_serializing_if = "BTreeMap::is_empty")]
    legacy_package_sha256: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    market_installs: BTreeMap<String, (String, String)>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub(super) struct KillSwitchSnapshot {
    pub rule_version: u64,
    pub fetched_at: u64,
    pub rules: Vec<KillSwitchRule>,
    pub blocked_ids: BTreeSet<String>,
}

impl KillSwitchSnapshot {
    pub(super) fn match_installed(&self, manifest: &pluginsystem::manifest::PluginManifest, sha: Option<&str>) -> Option<&KillSwitchRule> {
        let now = unix_now();
        self.rules.iter().find(|rule| {
            (rule.match_type != "sha256" || rule.action == "disable")
                && rule.matches(manifest.id.as_deref(), Some(&manifest.name), Some(&manifest.version), sha, now)
        })
    }

    fn matches(&self, id: Option<&str>, name: Option<&str>, version: Option<&str>, sha: Option<&str>) -> bool {
        let now = unix_now();
        self.rules.iter().any(|rule| rule.matches(id, name, version, sha, now))
    }
}

fn unix_now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default().as_secs()
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KillSwitchRule {
    #[serde(default)]
    id: String,
    #[serde(default)]
    rule_version: u64,
    #[serde(default)]
    reason: String,
    match_type: String,
    match_value: String,
    affected_versions: Option<Vec<String>>,
    action: String,
    enabled: bool,
    expires_at: Option<u64>,
}

impl KillSwitchRule {
    fn matches(&self, id: Option<&str>, name: Option<&str>, version: Option<&str>, sha: Option<&str>, now: u64) -> bool {
        if !self.enabled || !matches!(self.action.as_str(), "disable" | "block_install")
            || self.expires_at.is_some_and(|expiry| expiry <= now)
        {
            return false;
        }
        if self.affected_versions.as_ref().is_some_and(|versions| {
            !versions.is_empty() && version.is_some_and(|v| !versions.iter().any(|item| item == v))
        }) {
            return false;
        }
        let candidate = match self.match_type.as_str() {
            "manifest_id" => id,
            "manifest_name" => name,
            "sha256" => sha,
            _ => None,
        };
        let value = self.match_value.trim();
        !value.is_empty() && candidate.is_some_and(|v| v.eq_ignore_ascii_case(value))
    }
}

impl Default for PersistedState {
    fn default() -> Self {
        Self {
            version: FORMAT_VERSION,
            disabled_plugins: BTreeSet::new(),
            permissions: BTreeMap::new(),
            kill_switch: BTreeSet::new(),
            remote_kill_switch: KillSwitchSnapshot::default(),
            legacy_package_sha256: BTreeMap::new(),
            market_installs: BTreeMap::new(),
        }
    }
}

impl PersistedState {
    fn validate(&self) -> Result<(), String> {
        if self.version != FORMAT_VERSION {
            return Err(format!("不支持的插件状态文件版本 {}", self.version));
        }
        for grant in self.permissions.values().flatten() {
            if grant.scope != PermissionScope::Remembered
                || !permissions::resolve(&grant.permission).is_some_and(|definition| {
                    definition.raw_name == grant.permission
                        && definition.approval == Approval::Rememberable
                })
            {
                return Err(format!(
                    "插件状态文件包含无效的持久授权 {}",
                    grant.permission
                ));
            }
        }
        Ok(())
    }
}

pub struct PluginStore {
    path: PathBuf,
    state: PersistedState,
    session_grants: BTreeMap<String, Vec<PermissionGrant>>,
    suspended_grants: BTreeMap<String, usize>,
    revisions: BTreeMap<String, u64>,
    load_error: Option<String>,
}

impl PluginStore {
    pub fn load(path: PathBuf) -> Self {
        let loaded = Self::read(&path);
        let (state, load_error) = match loaded {
            Ok(state) => (state, None),
            Err(error) => (PersistedState::default(), Some(error)),
        };
        Self {
            path,
            state,
            session_grants: BTreeMap::new(),
            suspended_grants: BTreeMap::new(),
            revisions: BTreeMap::new(),
            load_error,
        }
    }

    fn read(path: &Path) -> Result<PersistedState, String> {
        let metadata = match fs::symlink_metadata(path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(PersistedState::default());
            }
            Err(error) => return Err(format!("无法检查插件状态文件 {}：{error}", path.display())),
        };
        if !metadata.is_file() {
            return Err(format!("插件状态路径不是普通文件：{}", path.display()));
        }
        let bytes = fs::read(path)
            .map_err(|error| format!("无法读取插件状态文件 {}：{error}", path.display()))?;
        let state: PersistedState = serde_json::from_slice(&bytes)
            .map_err(|error| format!("插件状态文件损坏 {}：{error}", path.display()))?;
        state.validate()?;
        Ok(state)
    }

    pub fn fail_closed(&self) -> bool {
        self.load_error.is_some()
    }

    pub fn error(&self) -> Option<&str> {
        self.load_error.as_deref()
    }

    pub fn ensure_writable(&self) -> Result<(), String> {
        match self.error() {
            Some(error) => Err(format!("插件系统已安全锁定：{error}")),
            None => Ok(()),
        }
    }

    fn update(&mut self, change: impl FnOnce(&mut PersistedState)) -> Result<(), String> {
        self.ensure_writable()?;
        let mut next = self.state.clone();
        change(&mut next);
        if let Err(error) = write_atomic(&self.path, &next) {
            self.load_error = Some(format!("无法保存插件状态 {}：{error}", self.path.display()));
            self.session_grants.clear();
            return self.ensure_writable();
        }
        self.state = next;
        Ok(())
    }

    /// 迁移限制性安全策略（停用与 Kill Switch）到已验证的固定 ID；
    /// 既有授权属于放权，绝不随身份变更自动继承，而是全部清除以要求用户重新确认。
    pub fn migrate_identity(&mut self, previous: &str, stable_id: &str) -> Result<(), String> {
        self.ensure_writable()?;
        if previous == stable_id {
            return Ok(());
        }
        if self.state.disabled_plugins.contains(previous)
            || self.state.kill_switch.contains(previous)
            || self.state.permissions.contains_key(previous)
            || self.state.permissions.contains_key(stable_id)
        {
            self.update(|state| {
                if state.disabled_plugins.remove(previous) {
                    state.disabled_plugins.insert(stable_id.into());
                }
                if state.kill_switch.remove(previous) {
                    state.kill_switch.insert(stable_id.into());
                }
                // 安全策略保留迁移，既有记住授权不自动继承。
                state.permissions.remove(previous);
                state.permissions.remove(stable_id);
            })?;
        }
        self.session_grants.remove(previous);
        self.session_grants.remove(stable_id);
        self.bump_revision(previous);
        self.bump_revision(stable_id);
        Ok(())
    }

    /// 未验证来源的本地更新进入 `run()` 前挂起旧授权，防止新包在提交前白嫖既有授权；
    /// 不修改磁盘，若更新失败回滚可通过 `resume_grants` 无损恢复原授权。
    pub fn suspend_grants(&mut self, identities: &[String]) {
        for id in identities {
            *self.suspended_grants.entry(id.clone()).or_insert(0) += 1;
            self.bump_revision(id);
        }
    }

    pub fn resume_grants(&mut self, identities: &[String]) {
        for id in identities {
            if let Some(count) = self.suspended_grants.get_mut(id) {
                if *count <= 1 {
                    self.suspended_grants.remove(id);
                } else {
                    *count -= 1;
                }
            }
            self.bump_revision(id);
        }
    }

    /// 未验证来源的本地更新提交成功后，原子清除所有相关身份上的既有记住授权与会话授权（保留停用与封禁）。
    pub fn revoke_grants_for_identities(&mut self, identities: &[String]) -> Result<(), String> {
        self.ensure_writable()?;
        let has_persisted = identities
            .iter()
            .any(|id| self.state.permissions.contains_key(id));
        if has_persisted {
            self.update(|state| {
                for id in identities {
                    state.permissions.remove(id);
                }
            })?;
        }
        for id in identities {
            self.session_grants.remove(id);
            self.bump_revision(id);
        }
        Ok(())
    }

    pub fn is_plugin_blocked_or_disabled(&self, plugin_id: &str) -> bool {
        self.fail_closed() || self.is_disabled(plugin_id) || self.is_blocked(plugin_id)
    }

    pub fn is_disabled(&self, plugin_id: &str) -> bool {
        self.state.disabled_plugins.contains(plugin_id)
    }

    pub fn is_blocked(&self, plugin_id: &str) -> bool {
        self.is_locally_blocked(plugin_id)
            || self.state.remote_kill_switch.blocked_ids.contains(plugin_id)
    }

    pub(super) fn is_locally_blocked(&self, plugin_id: &str) -> bool {
        self.fail_closed() || self.state.kill_switch.contains(plugin_id)
    }

    pub(super) fn remote_kill_switch(&self) -> &KillSwitchSnapshot {
        &self.state.remote_kill_switch
    }

    pub(super) fn record_market_install(
        &mut self,
        local: &str,
        source: Option<(&str, &str)>,
    ) -> Result<(), String> {
        self.update(|state| {
            state.market_installs.remove(local);
            if let Some((market, sha)) = source {
                state
                    .market_installs
                    .insert(local.into(), (market.into(), sha.into()));
            }
        })
    }

    pub(super) fn matches_market_install(&self, local: &str, market: &str, sha: &str) -> bool {
        self.state
            .market_installs
            .get(local)
            .is_some_and(|(id, digest)| id == market && digest.eq_ignore_ascii_case(sha))
            && self
                .state
                .market_installs
                .values()
                .filter(|(id, _)| id == market)
                .count()
                == 1
    }

    pub(super) fn legacy_package_sha256(&self, plugin_id: &str) -> Option<&str> {
        self.state.legacy_package_sha256.get(plugin_id).map(String::as_str)
    }

    pub(super) fn clear_owned_package_sha256s(
        &mut self,
        owned: &BTreeMap<String, String>,
    ) -> Result<(), String> {
        if self.state.legacy_package_sha256.keys().any(|id| owned.contains_key(id)) {
            self.update(|state| state.legacy_package_sha256.retain(|id, _| !owned.contains_key(id)))?;
        }
        Ok(())
    }

    pub(super) fn matches_remote_rule(
        &self, id: Option<&str>, name: Option<&str>, version: Option<&str>, sha: Option<&str>,
    ) -> bool {
        self.state.remote_kill_switch.matches(id, name, version, sha)
    }

    pub(super) fn apply_remote_kill_switch(&mut self, snapshot: KillSwitchSnapshot) -> Result<bool, String> {
        self.ensure_writable()?;
        let current = &self.state.remote_kill_switch;
        let ordering = (snapshot.rule_version, snapshot.fetched_at)
            .cmp(&(current.rule_version, current.fetched_at));
        if ordering.is_lt() || (ordering.is_eq() && snapshot.blocked_ids == current.blocked_ids) {
            return Ok(false);
        }
        self.update(|state| {
            if ordering.is_eq() {
                state.remote_kill_switch.blocked_ids = snapshot.blocked_ids;
            } else {
                state.remote_kill_switch = snapshot;
            }
        })?;
        for id in self.state.remote_kill_switch.blocked_ids.clone() {
            self.invalidate_session(&id);
        }
        Ok(true)
    }

    pub fn set_enabled(&mut self, plugin_id: &str, enabled: bool) -> Result<(), String> {
        self.ensure_writable()?;
        if enabled && self.is_blocked(plugin_id) {
            return Err("插件已命中停用保护，无法启用".into());
        }
        self.update(|state| {
            if enabled {
                state.disabled_plugins.remove(plugin_id);
            } else {
                state.disabled_plugins.insert(plugin_id.into());
            }
        })?;
        if !enabled {
            self.invalidate_session(plugin_id);
        }
        Ok(())
    }

    pub fn set_kill_switch(&mut self, plugin_id: &str, blocked: bool) -> Result<(), String> {
        self.update(|state| {
            if blocked {
                state.kill_switch.insert(plugin_id.into());
            } else {
                state.kill_switch.remove(plugin_id);
            }
        })?;
        if blocked {
            self.invalidate_session(plugin_id);
        }
        Ok(())
    }

    pub fn clear_uninstalled(&mut self, plugin_id: &str) -> Result<(), String> {
        self.update(|state| {
            state.disabled_plugins.remove(plugin_id);
            state.legacy_package_sha256.remove(plugin_id);
            state.market_installs.remove(plugin_id);
        })
    }

    fn invalidate_session(&mut self, plugin_id: &str) {
        self.session_grants.remove(plugin_id);
        self.bump_revision(plugin_id);
    }

    fn bump_revision(&mut self, plugin_id: &str) {
        *self.revisions.entry(plugin_id.into()).or_default() += 1;
    }

    pub fn revision(&self, plugin_id: &str) -> u64 {
        self.revisions.get(plugin_id).copied().unwrap_or_default()
    }

    pub fn grants(&self, plugin_id: &str) -> Vec<PermissionGrant> {
        if self.fail_closed() {
            return Vec::new();
        }
        self.state
            .permissions
            .get(plugin_id)
            .into_iter()
            .flatten()
            .chain(self.session_grants.get(plugin_id).into_iter().flatten())
            .cloned()
            .collect()
    }

    pub fn check_permission(
        &self,
        plugin_id: &str,
        permission: &str,
        device: Option<&str>,
    ) -> bool {
        let Some(definition) = permissions::resolve(permission) else {
            return false;
        };
        if self.is_plugin_blocked_or_disabled(plugin_id)
            || self.suspended_grants.contains_key(plugin_id)
            || definition.approval == Approval::AlwaysConfirm
        {
            return false;
        }
        let device = device.and_then(permissions::normalize_device_scope);
        self.state
            .permissions
            .get(plugin_id)
            .into_iter()
            .flatten()
            .chain(self.session_grants.get(plugin_id).into_iter().flatten())
            .any(|grant| {
                grant.permission == definition.raw_name
                    && match &grant.scope {
                        PermissionScope::Session | PermissionScope::Remembered => {
                            definition.approval == Approval::Rememberable
                        }
                        PermissionScope::Scoped(expected) => device.as_ref() == Some(expected),
                    }
            })
    }

    pub fn set_permission(
        &mut self,
        plugin_id: &str,
        permission: &PermissionDefinition,
        scope: PermissionScope,
        granted: bool,
    ) -> Result<(), String> {
        self.ensure_writable()?;
        if granted {
            if self.is_plugin_blocked_or_disabled(plugin_id) {
                return Err("插件已停用或被封禁".into());
            }
            match (&scope, permission.approval) {
                (_, Approval::AlwaysConfirm) => {
                    return Err("高危操作必须逐次确认，不能保存授权".into());
                }
                (PermissionScope::Scoped(device), _)
                    if permissions::normalize_device_scope(device).as_ref() == Some(device) => {}
                (
                    PermissionScope::Session | PermissionScope::Remembered,
                    Approval::Rememberable,
                ) => {}
                _ => return Err("该权限必须绑定本次会话和具体设备".into()),
            }
        }

        let grant = PermissionGrant {
            permission: permission.raw_name.clone(),
            scope,
        };
        if grant.scope == PermissionScope::Remembered {
            self.update(|state| update_grants(&mut state.permissions, plugin_id, grant, granted))?;
        } else {
            update_grants(&mut self.session_grants, plugin_id, grant, granted);
        }
        // 允许用户在当前弹窗附带保存授权，不撤销该弹窗的单次确认。
        if !granted {
            self.bump_revision(plugin_id);
        }
        Ok(())
    }

    pub fn revoke_all_permissions(&mut self, plugin_id: &str) -> Result<(), String> {
        self.update(|state| {
            state.permissions.remove(plugin_id);
        })?;
        self.invalidate_session(plugin_id);
        Ok(())
    }
}

fn update_grants(
    grants: &mut BTreeMap<String, Vec<PermissionGrant>>,
    plugin_id: &str,
    grant: PermissionGrant,
    granted: bool,
) {
    if granted {
        let entries = grants.entry(plugin_id.into()).or_default();
        if !entries.contains(&grant) {
            entries.push(grant);
        }
    } else if let Some(entries) = grants.get_mut(plugin_id) {
        entries.retain(|entry| entry != &grant);
        if entries.is_empty() {
            grants.remove(plugin_id);
        }
    }
}

fn write_atomic(path: &Path, state: &PersistedState) -> io::Result<()> {
    let bytes = serde_json::to_vec_pretty(state)?;
    let sequence = NEXT_TEMP_FILE.fetch_add(1, Ordering::Relaxed);
    let temp = path.with_extension(format!("{}.{}.tmp", std::process::id(), sequence));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let written = file.write_all(&bytes).and_then(|()| file.sync_all());
    drop(file);
    let replaced = written.and_then(|()| fs::rename(&temp, path));
    if replaced.is_err() {
        let _ = fs::remove_file(&temp);
    }
    replaced
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) struct TestDirectory(pub(crate) PathBuf);

    impl TestDirectory {
        pub(crate) fn new() -> Self {
            let sequence = NEXT_TEMP_FILE.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir()
                .join(format!("wristry-store-{}-{sequence}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        pub(crate) fn state_file(&self) -> PathBuf {
            self.0.join("plugin-state.json")
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn atomic_replacement_preserves_disabled_state_and_remembered_grants() {
        let dir = TestDirectory::new();
        let mut store = PluginStore::load(dir.state_file());
        store.set_enabled("disabled-plugin", false).unwrap();
        store
            .set_permission(
                "active",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        let restarted = PluginStore::load(dir.state_file());
        assert!(restarted.is_plugin_blocked_or_disabled("disabled-plugin"));
        assert!(restarted.check_permission("active", "device", None));
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn corrupt_or_unreadable_state_fail_closed_and_is_preserved() {
        let dir = TestDirectory::new();
        let path = dir.state_file();
        for contents in [
            b"broken json".as_slice(),
            b"{}",
            b"{\"version\":99,\"disabled_plugins\":[],\"permissions\":{},\"kill_switch\":[]}",
        ] {
            fs::write(&path, contents).unwrap();
            let mut store = PluginStore::load(path.clone());
            assert!(store.fail_closed());
            assert!(store.is_plugin_blocked_or_disabled("unknown-plugin"));
            assert!(store.set_enabled("unknown-plugin", true).is_err());
            assert_eq!(fs::read(&path).unwrap(), contents);
        }
        assert!(PluginStore::load(dir.0.clone()).fail_closed());
    }

    #[test]
    fn high_risk_cannot_be_saved_and_scoped_grants_end_on_restart() {
        let dir = TestDirectory::new();
        let path = dir.state_file();
        let mut store = PluginStore::load(path.clone());
        assert!(
            store
                .set_permission(
                    "demo",
                    permissions::resolve("browser").unwrap(),
                    PermissionScope::Remembered,
                    true
                )
                .is_err()
        );
        let request = permissions::resolve("request").unwrap();
        assert!(
            store
                .set_permission("demo", request, PermissionScope::Session, true)
                .is_err()
        );
        store
            .set_permission(
                "demo",
                request,
                PermissionScope::parse("scoped:AA:BB").unwrap(),
                true,
            )
            .unwrap();
        assert!(store.check_permission("demo", "request", Some("AA:BB")));
        assert!(!store.check_permission("demo", "request", Some("AA:CC")));
        assert!(!PluginStore::load(path).check_permission("demo", "request", Some("AA:BB")));
    }

    #[test]
    fn kill_switch_survives_restart_and_overrides_enable() {
        let dir = TestDirectory::new();
        let mut store = PluginStore::load(dir.state_file());
        store.set_kill_switch("demo", true).unwrap();
        let mut restarted = PluginStore::load(dir.state_file());
        assert!(restarted.is_plugin_blocked_or_disabled("demo"));
        assert!(restarted.set_enabled("demo", true).is_err());
        restarted.set_kill_switch("demo", false).unwrap();
        assert!(!restarted.is_plugin_blocked_or_disabled("demo"));
    }

    #[test]
    fn legacy_disable_and_kill_switch_survive_id_upgrade_rename_and_restart() {
        let dir = TestDirectory::new();
        let path = dir.state_file();
        let mut store = PluginStore::load(path.clone());
        let device = permissions::resolve("device").unwrap();
        let request = permissions::resolve("request").unwrap();
        store
            .set_permission("old", device, PermissionScope::Remembered, true)
            .unwrap();
        store
            .set_permission(
                "old",
                request,
                PermissionScope::parse("scoped:AA:BB").unwrap(),
                true,
            )
            .unwrap();
        store.set_enabled("old", false).unwrap();
        store.set_kill_switch("old", true).unwrap();

        // old (无 ID) → old (org.example.clock) → renamed (同一 ID)。
        // 停用与 Kill Switch 必须迁移保留；旧记住授权与会话授权绝不自动继承。
        let id = "org.example.clock";
        store.migrate_identity("old", id).unwrap();
        store.migrate_identity("old", id).unwrap();
        assert!(!store.check_permission(id, "request", Some("AA:BB")));
        let mut restarted = PluginStore::load(path);
        assert!(!restarted.is_plugin_blocked_or_disabled("old"));
        assert!(!restarted.is_plugin_blocked_or_disabled("renamed"));
        assert!(restarted.is_disabled(id));
        assert!(restarted.is_blocked(id));
        assert!(restarted.set_enabled(id, true).is_err());
        restarted.set_kill_switch(id, false).unwrap();
        assert!(restarted.is_plugin_blocked_or_disabled(id));
        restarted.set_enabled(id, true).unwrap();
        assert!(!restarted.check_permission(id, "device", None));
        assert!(!restarted.check_permission("old", "device", None));
        assert!(restarted.grants("old").is_empty());
        assert!(restarted.grants(id).is_empty());
    }

    #[test]
    fn unverified_update_suspends_and_clears_grants_while_rollback_preserves_them() {
        let dir = TestDirectory::new();
        let path = dir.state_file();
        let mut store = PluginStore::load(path.clone());
        let device = permissions::resolve("device").unwrap();
        let request = permissions::resolve("request").unwrap();
        let id = "org.example.demo";
        store
            .set_permission(id, device, PermissionScope::Remembered, true)
            .unwrap();
        store
            .set_permission(
                id,
                request,
                PermissionScope::parse("scoped:AA:BB").unwrap(),
                true,
            )
            .unwrap();

        // 1) 挂起期间新包不得继承旧授权；若回滚恢复，旧授权完好无损。
        let ids = vec![id.to_owned()];
        store.suspend_grants(&ids);
        assert!(!store.check_permission(id, "device", None));
        assert!(!store.check_permission(id, "request", Some("AA:BB")));
        store.resume_grants(&ids);
        assert!(store.check_permission(id, "device", None));
        assert!(store.check_permission(id, "request", Some("AA:BB")));

        // 2) 未验证本地覆盖提交后：既有记住授权与会话授权全部清除，重启后仍为空。
        store.revoke_grants_for_identities(&ids).unwrap();
        assert!(!store.check_permission(id, "device", None));
        assert!(!store.check_permission(id, "request", Some("AA:BB")));
        let restarted = PluginStore::load(path);
        assert!(!restarted.check_permission(id, "device", None));
        assert!(restarted.grants(id).is_empty());
    }

    #[test]
    fn failed_migration_keeps_legacy_policy_on_disk_for_rollback() {
        let dir = TestDirectory::new();
        let path = dir.state_file();
        let mut store = PluginStore::load(path.clone());
        store
            .set_permission(
                "old",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        store.set_enabled("old", false).unwrap();
        store.set_kill_switch("old", true).unwrap();
        let backup = path.with_extension("backup");
        fs::rename(&path, &backup).unwrap();
        fs::create_dir(&path).unwrap();

        assert!(store.migrate_identity("old", "org.example.clock").is_err());
        assert!(store.fail_closed());
        fs::remove_dir(&path).unwrap();
        fs::rename(backup, &path).unwrap();
        let restarted = PluginStore::load(path);
        assert!(restarted.is_disabled("old"));
        assert!(restarted.is_blocked("old"));
        assert_eq!(restarted.grants("old").len(), 1);
        assert!(!restarted.is_plugin_blocked_or_disabled("org.example.clock"));
        assert!(restarted.grants("org.example.clock").is_empty());
    }

    #[test]
    fn interrupted_unverified_overwrite_recovery_restores_backup_and_clears_persisted_grants() {
        let dir = TestDirectory::new();
        let app_data = dir.0.join("app-data");
        let app_cache = dir.0.join("app-cache");
        let plugin_root = app_data.join("plugins");
        let backup_dir = app_data.join(".astrobox-plugin-backup").join("demo");
        let dest_dir = plugin_root.join("demo");
        let plugin_data = app_data.join("plugin-data");
        let state_path = app_data.join("plugin-state.json");
        fs::create_dir_all(&plugin_data).unwrap();
        fs::create_dir_all(&app_cache).unwrap();

        let make_manifest = |version: &str| {
            serde_json::json!({
                "name": "demo",
                "icon": "icon.png",
                "version": version,
                "description": "demo",
                "author": "test",
                "website": "https://example.invalid",
                "entry": "plugin.wasm",
                "wasi_version": 3,
                "api_level": 4,
                "permissions": ["device"]
            })
        };
        let write_pkg = |target: &Path, version: &str| {
            fs::create_dir_all(target).unwrap();
            fs::write(
                target.join("manifest.json"),
                serde_json::to_vec(&make_manifest(version)).unwrap(),
            )
            .unwrap();
        };

        // 1) 登记已安装的旧版无 ID 插件 "demo"，并在 plugin-state.json 中记住 device 授权。
        fs::write(
            plugin_data.join("owners.json"),
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": null,
                    "source": null,
                    "retained": false
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut store = PluginStore::load(state_path.clone());
        store
            .set_permission(
                "demo",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        assert!(store.check_permission("demo", "device", None));

        // 2) 场景 A：模拟本地同名未验证覆盖刚把 v2.0.0 放入 plugins/demo、旧包 v1.0.0 仍在 backup，
        //    WAL 已落盘但进程在落盘清除授权前崩溃重启。
        let wal_path = plugin_data.join("pending-grant-revocations.json");
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo"] })).unwrap(),
        )
        .unwrap();
        write_pkg(&backup_dir, "1.0.0");
        write_pkg(&dest_dir, "2.0.0");

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let state_path_a = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = state_path_a.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();

        let restored: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(restored["version"], "1.0.0");
        assert!(!backup_dir.exists());
        assert!(!wal_path.exists());
        let after_a = PluginStore::load(state_path.clone());
        assert!(!after_a.check_permission("demo", "device", None));
        assert!(after_a.grants("demo").is_empty());

        // 3) 场景 B：模拟无 backup（例如新包已就位且备份不存在），WAL 仍强制在启动前清掉旧授权。
        let mut store_b = PluginStore::load(state_path.clone());
        store_b
            .set_permission(
                "demo",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        write_pkg(&dest_dir, "2.0.0");
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo"] })).unwrap(),
        )
        .unwrap();
        let state_path_b = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = state_path_b.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();

        assert!(!wal_path.exists());
        let after_b = PluginStore::load(state_path.clone());
        assert!(!after_b.check_permission("demo", "device", None));
        assert!(after_b.grants("demo").is_empty());

        // 4) 场景 C：状态文件损坏进入 fail-closed 时，恢复必须报错阻断启动并保留 WAL。
        fs::write(&state_path, b"corrupt-state").unwrap();
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo"] })).unwrap(),
        )
        .unwrap();
        let state_path_c = state_path.clone();
        let err = rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = state_path_c.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ));
        assert!(err.is_err());
        assert!(wal_path.exists());
    }

    #[test]
    fn no_id_to_stable_id_interrupted_upgrade_protects_backup_and_clears_grants() {
        let dir = TestDirectory::new();
        let app_data = dir.0.join("app-data");
        let app_cache = dir.0.join("app-cache");
        let plugin_root = app_data.join("plugins");
        let backup_dir = app_data.join(".astrobox-plugin-backup").join("demo");
        let dest_dir = plugin_root.join("demo");
        let plugin_data = app_data.join("plugin-data");
        let state_path = app_data.join("plugin-state.json");
        fs::create_dir_all(&plugin_data).unwrap();
        fs::create_dir_all(&app_cache).unwrap();

        let make_manifest = |version: &str, id: Option<&str>| {
            let mut val = serde_json::json!({
                "name": "demo",
                "icon": "icon.png",
                "version": version,
                "description": "demo",
                "author": "test",
                "website": "https://example.invalid",
                "entry": "plugin.wasm",
                "wasi_version": 3,
                "api_level": 4,
                "permissions": ["device"]
            });
            if let Some(id) = id {
                val["id"] = serde_json::json!(id);
            }
            val
        };
        let write_pkg = |target: &Path, version: &str, id: Option<&str>| {
            fs::create_dir_all(target).unwrap();
            fs::write(
                target.join("manifest.json"),
                serde_json::to_vec(&make_manifest(version, id)).unwrap(),
            )
            .unwrap();
        };

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let wal_path = plugin_data.join("pending-grant-revocations.json");

        // 1) 新归属尚未提交（旧归属为无 ID），目标清单损坏：恢复必须还原旧包 v1.0.0 并清除旧授权。
        fs::write(
            plugin_data.join("owners.json"),
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": null,
                    "source": null,
                    "retained": false
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut store = PluginStore::load(state_path.clone());
        store
            .set_permission(
                "demo",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo", "org.example.demo"] }))
                .unwrap(),
        )
        .unwrap();
        write_pkg(&backup_dir, "1.0.0", None);
        fs::create_dir_all(&dest_dir).unwrap();
        fs::write(dest_dir.join("manifest.json"), b"{corrupt").unwrap();

        let sp1 = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = sp1.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();
        let restored: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(restored["version"], "1.0.0");
        assert!(!backup_dir.exists());
        assert!(!wal_path.exists());
        assert!(PluginStore::load(state_path.clone()).grants("demo").is_empty());

        // 2) 新归属已提交为固定 ID，但目标清单损坏：绝不误删旧备份（保留 backup_dir）。
        fs::write(
            plugin_data.join("owners.json"),
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": "org.example.demo",
                    "source": null,
                    "retained": false
                }
            }))
            .unwrap(),
        )
        .unwrap();
        write_pkg(&backup_dir, "1.0.0", None);
        fs::write(dest_dir.join("manifest.json"), b"{corrupt").unwrap();
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo", "org.example.demo"] }))
                .unwrap(),
        )
        .unwrap();

        let sp2 = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = sp2.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();
        assert!(backup_dir.exists(), "目标清单损坏时不得删除唯一旧备份");
        assert!(!wal_path.exists());

        // 2.5) 模拟已提交固定 ID、保留了无 ID 旧备份后，再次导入同名同 ID 重试包（清单匹配但缺入口文件），
        //      刚移入 dest_dir、WAL 仍在即崩溃退出：第一次重启与第二次重启都必须保留旧备份且清除旧授权。
        write_pkg(&dest_dir, "2.0.1", Some("org.example.demo")); // 故意不写 plugin.wasm
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo", "org.example.demo"] }))
                .unwrap(),
        )
        .unwrap();
        let sp25a = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = sp25a.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();
        assert!(backup_dir.exists(), "重试崩溃首次重启必须保留唯一旧备份");
        assert!(!dest_dir.exists(), "未提交重试目录必须清理");
        assert!(!wal_path.exists());
        // 第二次重启（WAL 已清）仍不得误删旧备份
        let sp25b = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = sp25b.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();
        assert!(backup_dir.exists(), "二次重启仍必须保留唯一旧备份");

        // 恢复损坏 dest_dir 以继续校验 prepare_destination_backup 场景 3
        fs::create_dir_all(&dest_dir).unwrap();
        fs::write(dest_dir.join("manifest.json"), b"{corrupt").unwrap();

        // 3) 重试导入时目标目录仍损坏、backup_dir 仍为唯一完好旧包：
        //    prepare_destination_backup 必须保留 backup_dir 不被损坏目录覆盖，并仅清理损坏的目标目录。
        let preserved =
            pluginsystem::manager::prepare_destination_backup(&dest_dir, &backup_dir).unwrap();
        assert!(preserved);
        assert!(!dest_dir.exists());
        let kept: serde_json::Value =
            serde_json::from_slice(&fs::read(backup_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(kept["version"], "1.0.0");

        // 4) 正常场景（目标目录有效）：先由 prepare_destination_backup 用新目标目录替换过时备份，
        //    再写入 WAL；若在移入新包前崩溃，重启恢复必须无损还原 2.0.0 到目标目录并清理 WAL。
        write_pkg(&dest_dir, "2.0.0", Some("org.example.demo"));
        let preserved_normal =
            pluginsystem::manager::prepare_destination_backup(&dest_dir, &backup_dir).unwrap();
        assert!(!preserved_normal);
        assert!(!dest_dir.exists());
        let backed_up: serde_json::Value =
            serde_json::from_slice(&fs::read(backup_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(backed_up["version"], "2.0.0");

        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo", "org.example.demo"] }))
                .unwrap(),
        )
        .unwrap();
        let sp5 = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = sp5.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();
        assert!(dest_dir.exists(), "WAL 已写但尚未替换目录时崩溃，重启必须还原 2.0.0");
        assert!(!backup_dir.exists());
        assert!(!wal_path.exists());
        let restored: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(restored["version"], "2.0.0");
    }

    #[test]
    fn legacy_3dfbbb30_wal_recovery_keeps_committed_stable_id_plugin_and_clears_grants() {
        let dir = TestDirectory::new();
        let app_data = dir.0.join("app-data");
        let app_cache = dir.0.join("app-cache");
        let plugin_root = app_data.join("plugins");
        let backup_dir = app_data.join(".astrobox-plugin-backup").join("demo");
        let dest_dir = plugin_root.join("demo");
        let plugin_data = app_data.join("plugin-data");
        let state_path = app_data.join("plugin-state.json");
        let wal_path = plugin_data.join("pending-grant-revocations.json");
        fs::create_dir_all(&plugin_data).unwrap();
        fs::create_dir_all(&app_cache).unwrap();

        let write_pkg = |target: &Path, version: &str, id: Option<&str>, with_entry: bool| {
            fs::create_dir_all(target).unwrap();
            let mut val = serde_json::json!({
                "name": "demo",
                "icon": "icon.png",
                "version": version,
                "description": "demo",
                "author": "test",
                "website": "https://example.invalid",
                "entry": "plugin.wasm",
                "wasi_version": 3,
                "api_level": 4,
                "permissions": ["device"]
            });
            if let Some(id) = id {
                val["id"] = serde_json::json!(id);
            }
            fs::write(
                target.join("manifest.json"),
                serde_json::to_vec(&val).unwrap(),
            )
            .unwrap();
            if with_entry {
                fs::write(target.join("plugin.wasm"), b"\0asm\x01\0\0\0").unwrap();
            }
        };

        // 模拟 3dfbbb30 遗留现场：owners.json 已提交固定 ID（无 commit_seq），
        // 目标目录已有完整 2.0.0，旧备份仍为无 ID 1.0.0，且旧格式数组 WAL 未清。
        fs::write(
            plugin_data.join("owners.json"),
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": "org.example.demo",
                    "source": null,
                    "retained": false
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut store = PluginStore::load(state_path.clone());
        store
            .set_permission(
                "demo",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        write_pkg(&backup_dir, "1.0.0", None, true);
        write_pkg(&dest_dir, "2.0.0", Some("org.example.demo"), true);
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo", "org.example.demo"] }))
                .unwrap(),
        )
        .unwrap();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let preserved_root = app_data.join(".astrobox-plugin-preserved-backup");
        for _ in 0..2 {
            let sp = state_path.clone();
            let failed = rt
                .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                    &plugin_root,
                    &app_data,
                    &app_cache,
                    move |identities| {
                        let path = sp.clone();
                        async move {
                            let mut restarted = PluginStore::load(path);
                            restarted
                                .revoke_grants_for_identities(&identities)
                                .map_err(anyhow::Error::msg)
                        }
                    },
                ))
                .unwrap();
            assert!(failed.is_empty());
            let current: serde_json::Value =
                serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
            assert_eq!(current["version"], "2.0.0");
            assert!(dest_dir.join("plugin.wasm").is_file());
            assert!(!backup_dir.exists());
            assert!(!wal_path.exists());
            let preserved_entries: Vec<_> = fs::read_dir(&preserved_root)
                .unwrap()
                .map(|entry| entry.unwrap().path())
                .collect();
            assert_eq!(
                preserved_entries.len(),
                1,
                "旧备份应无损转移至 .astrobox-plugin-preserved-backup 而非删除"
            );
            let preserved_manifest: serde_json::Value = serde_json::from_slice(
                &fs::read(preserved_entries[0].join("manifest.json")).unwrap(),
            )
            .unwrap();
            assert_eq!(preserved_manifest["version"], "1.0.0");
            assert!(preserved_entries[0].join("plugin.wasm").is_file());
            let after = PluginStore::load(state_path.clone());
            assert!(after.grants("demo").is_empty());
            assert!(after.grants("org.example.demo").is_empty());
        }

        // 若旧归属为已验证来源（source.is_some()），legacy 数组 WAL 绝不可保留可能未提交的覆盖目录，
        // 必须移除 dest_dir 并保留 backup_dir 在原位。
        fs::write(
            plugin_data.join("owners.json"),
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": "org.example.demo",
                    "source": "https://example.org/plugins/demo/",
                    "retained": false
                }
            }))
            .unwrap(),
        )
        .unwrap();
        write_pkg(&backup_dir, "1.0.0", None, true);
        write_pkg(&dest_dir, "2.0.0", Some("org.example.demo"), true);
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({ "demo": ["demo", "org.example.demo"] }))
                .unwrap(),
        )
        .unwrap();
        let sp_verified = state_path.clone();
        let failed = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                move |identities| {
                    let path = sp_verified.clone();
                    async move {
                        let mut restarted = PluginStore::load(path);
                        restarted
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap();
        assert!(failed.is_empty());
        assert!(!dest_dir.exists(), "已验证来源的 legacy 目标目录必须移除");
        assert!(backup_dir.exists(), "已验证来源的旧备份必须保留在 backup_dir 原位");
        assert!(!wal_path.exists());
    }

    #[test]
    fn rollback_failure_preserves_wal_revokes_grants_and_blocks_plugin_load() {
        let dir = TestDirectory::new();
        let app_data = dir.0.join("app-data");
        let app_cache = dir.0.join("app-cache");
        let plugin_root = app_data.join("plugins");
        let backup_dir = app_data.join(".astrobox-plugin-backup").join("demo-100-1");
        let dest_dir = plugin_root.join("demo");
        let plugin_data = app_data.join("plugin-data");
        let owners_path = plugin_data.join("owners.json");
        let wal_path = plugin_data.join("pending-grant-revocations.json");
        let state_path = app_data.join("plugin-state.json");
        fs::create_dir_all(&plugin_data).unwrap();
        fs::create_dir_all(&app_cache).unwrap();

        let write_pkg = |target: &Path, version: &str| {
            fs::create_dir_all(target).unwrap();
            fs::write(
                target.join("manifest.json"),
                serde_json::to_vec(&serde_json::json!({
                    "id": "org.example.demo",
                    "name": "demo",
                    "icon": "icon.png",
                    "version": version,
                    "description": "demo",
                    "author": "test",
                    "website": "https://example.invalid",
                    "entry": "plugin.wasm",
                    "wasi_version": 3,
                    "api_level": 4,
                    "permissions": ["device"]
                }))
                .unwrap(),
            )
            .unwrap();
            fs::write(target.join("plugin.wasm"), b"\0asm\x01\0\0\0").unwrap();
        };

        let verified_source = "https://example.org/plugins/demo/";
        fs::write(
            &owners_path,
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": "org.example.demo",
                    "source": verified_source,
                    "retained": false,
                    "commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut store = PluginStore::load(state_path.clone());
        store
            .set_permission(
                "org.example.demo",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        assert!(store.check_permission("org.example.demo", "device", None));

        write_pkg(&backup_dir, "1.0.0");
        write_pkg(&dest_dir, "2.0.0");
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "identities": ["demo", "org.example.demo"],
                    "pre_commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 模拟目标目录被占用导致 recover_backup 返回 Err：
        // - Windows 上保持 dest_dir/plugin.wasm 打开的文件句柄，使目录 rename 失败；
        // - 非 Windows 上将 plugin_root 设为只读权限使目录 rename 失败。
        #[cfg(windows)]
        let held_file = {
            use std::os::windows::fs::OpenOptionsExt;
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(dest_dir.join("plugin.wasm"))
                .unwrap()
        };
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&plugin_root, fs::Permissions::from_mode(0o555)).unwrap();
        }

        let sp1 = state_path.clone();
        let failed = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                move |identities| {
                    let path = sp1.clone();
                    async move {
                        let mut restarted = PluginStore::load(path);
                        restarted
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap();

        assert!(
            failed.contains("demo"),
            "回滚失败必须记录失败目录 demo，实际: {failed:?}"
        );
        assert!(
            PluginStore::load(state_path.clone())
                .grants("org.example.demo")
                .is_empty(),
            "即使回滚失败也必须先撤销旧授权（fail-closed）"
        );
        assert!(wal_path.exists(), "回滚失败时绝不可删除 WAL");
        assert!(backup_dir.exists(), "回滚失败时旧备份必须仍在原位");
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &dest_dir,
                &failed,
            )
            .unwrap()
            .is_some(),
            "回滚失败的目录必须被拒绝加载"
        );
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &dest_dir,
                &std::collections::HashSet::new(),
            )
            .unwrap()
            .is_some(),
            "即使不看 failed_folders，盘上保留的未提交 WAL 也必须阻断加载"
        );

        // 解除占用并模拟下次重启恢复：应成功还原 1.0.0、清理 WAL，且解除加载阻断。
        #[cfg(windows)]
        drop(held_file);
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&plugin_root, fs::Permissions::from_mode(0o755)).unwrap();
        }

        let sp2 = state_path.clone();
        let failed_retry = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                move |identities| {
                    let path = sp2.clone();
                    async move {
                        let mut restarted = PluginStore::load(path);
                        restarted
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap();
        assert!(failed_retry.is_empty());
        assert!(!backup_dir.exists());
        assert!(!wal_path.exists());
        let restored: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(restored["version"], "1.0.0");
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &dest_dir,
                &failed_retry,
            )
            .unwrap()
            .is_none(),
            "成功回滚并清除 WAL 后应允许正常加载旧包"
        );
    }

    #[test]
    fn verified_same_id_local_overwrite_zero_window_recovery_with_commit_seq() {
        let dir = TestDirectory::new();
        let app_data = dir.0.join("app-data");
        let app_cache = dir.0.join("app-cache");
        let plugin_root = app_data.join("plugins");
        let backup_dir = app_data.join(".astrobox-plugin-backup").join("demo");
        let dest_dir = plugin_root.join("demo");
        let plugin_data = app_data.join("plugin-data");
        let owners_path = plugin_data.join("owners.json");
        let wal_path = plugin_data.join("pending-grant-revocations.json");
        let state_path = app_data.join("plugin-state.json");
        fs::create_dir_all(&plugin_data).unwrap();
        fs::create_dir_all(&app_cache).unwrap();

        let write_pkg = |target: &Path, version: &str| {
            fs::create_dir_all(target).unwrap();
            fs::write(
                target.join("manifest.json"),
                serde_json::to_vec(&serde_json::json!({
                    "id": "org.example.demo",
                    "name": "demo",
                    "icon": "icon.png",
                    "version": version,
                    "description": "demo",
                    "author": "test",
                    "website": "https://example.invalid",
                    "entry": "plugin.wasm",
                    "wasi_version": 3,
                    "api_level": 4,
                    "permissions": ["device"]
                }))
                .unwrap(),
            )
            .unwrap();
            fs::write(target.join("plugin.wasm"), b"\0asm\x01\0\0\0").unwrap();
        };

        let verified_source = "https://example.org/plugins/demo/";
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1) commit(plan) 前崩溃：owners.json 仍为 commit_seq=1 + verified source，
        //    WAL 记录 pre_commit_seq=1 -> Uncommitted -> 必须还原旧包 1.0.0 并清掉旧授权与 WAL。
        fs::write(
            &owners_path,
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": "org.example.demo",
                    "source": verified_source,
                    "retained": false,
                    "commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut store1 = PluginStore::load(state_path.clone());
        store1
            .set_permission(
                "org.example.demo",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        write_pkg(&backup_dir, "1.0.0");
        write_pkg(&dest_dir, "2.0.0");
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "identities": ["demo", "org.example.demo"],
                    "pre_commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let sp1 = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = sp1.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();

        let restored_v1: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(restored_v1["version"], "1.0.0");
        assert!(!backup_dir.exists());
        assert!(!wal_path.exists());
        assert!(PluginStore::load(state_path.clone()).grants("org.example.demo").is_empty());
        let owners_v1: serde_json::Value =
            serde_json::from_slice(&fs::read(&owners_path).unwrap()).unwrap();
        assert_eq!(owners_v1["demo"]["source"], verified_source);
        assert_eq!(owners_v1["demo"]["commit_seq"], 1);

        // 2) commit(plan) 后、清 WAL 前崩溃：owners.json 已原子推进为 commit_seq=2 + source=null，
        //    WAL 仍携带 pre_commit_seq=1 -> AlreadyCommitted -> 保留新包 2.0.0、删旧备份与 WAL，
        //    且 owners.json 保持 source=null，杜绝“新包保留却沿用旧 verified source”的窗口。
        fs::write(
            &owners_path,
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": "org.example.demo",
                    "source": null,
                    "retained": false,
                    "commit_seq": 2
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut store2 = PluginStore::load(state_path.clone());
        store2
            .set_permission(
                "org.example.demo",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        write_pkg(&backup_dir, "1.0.0");
        write_pkg(&dest_dir, "2.0.0");
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "identities": ["demo", "org.example.demo"],
                    "pre_commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let sp2 = state_path.clone();
        rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
            &plugin_root,
            &app_data,
            &app_cache,
            move |identities| {
                let path = sp2.clone();
                async move {
                    let mut restarted = PluginStore::load(path);
                    restarted
                        .revoke_grants_for_identities(&identities)
                        .map_err(anyhow::Error::msg)
                }
            },
        ))
        .unwrap();

        let kept_v2: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(kept_v2["version"], "2.0.0");
        assert!(!backup_dir.exists());
        assert!(!wal_path.exists());
        assert!(PluginStore::load(state_path).grants("org.example.demo").is_empty());
        let owners_v2: serde_json::Value =
            serde_json::from_slice(&fs::read(&owners_path).unwrap()).unwrap();
        assert!(owners_v2["demo"]["source"].is_null());
        assert_eq!(owners_v2["demo"]["commit_seq"], 2);
    }

    #[test]
    fn first_local_install_without_backup_interruption_recovery_in_host() {
        let dir = TestDirectory::new();
        let app_data = dir.0.join("app-data");
        let app_cache = dir.0.join("app-cache");
        let plugin_root = app_data.join("plugins");
        let backup_root = app_data.join(".astrobox-plugin-backup");
        let dest_dir = plugin_root.join("fresh");
        let plugin_data = app_data.join("plugin-data");
        let owners_path = plugin_data.join("owners.json");
        let wal_path = plugin_data.join("pending-grant-revocations.json");
        let state_path = app_data.join("plugin-state.json");
        fs::create_dir_all(&plugin_data).unwrap();
        fs::create_dir_all(&app_cache).unwrap();

        let write_pkg = |target: &Path, version: &str| {
            fs::create_dir_all(target).unwrap();
            fs::write(
                target.join("manifest.json"),
                serde_json::to_vec(&serde_json::json!({
                    "id": "org.example.fresh",
                    "name": "fresh",
                    "icon": "icon.png",
                    "version": version,
                    "description": "fresh",
                    "author": "test",
                    "website": "https://example.invalid",
                    "entry": "plugin.wasm",
                    "wasi_version": 3,
                    "api_level": 4,
                    "permissions": ["device"]
                }))
                .unwrap(),
            )
            .unwrap();
            fs::write(target.join("plugin.wasm"), b"\0asm\x01\0\0\0").unwrap();
        };

        let write_first_install_wal = || {
            fs::write(
                &wal_path,
                serde_json::to_vec(&serde_json::json!({
                    "fresh": {
                        "identities": ["fresh", "org.example.fresh"],
                        "pre_commit_seq": null
                    }
                }))
                .unwrap(),
            )
            .unwrap();
        };

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1) 首次本地安装、无旧备份、commit 前中断（目录正常可删）：
        //    重启恢复必须删除未提交目录 plugins/fresh、撤销既有授权并清除 WAL。
        let mut store1 = PluginStore::load(state_path.clone());
        store1
            .set_permission(
                "org.example.fresh",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        assert!(store1.check_permission("org.example.fresh", "device", None));
        write_pkg(&dest_dir, "1.0.0");
        write_first_install_wal();
        assert!(!backup_root.exists());
        assert!(!owners_path.exists());

        let sp1 = state_path.clone();
        let failed1 = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                move |identities| {
                    let path = sp1.clone();
                    async move {
                        let mut restarted = PluginStore::load(path);
                        restarted
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap();
        assert!(failed1.is_empty());
        assert!(!dest_dir.exists(), "未提交的首次安装目录必须被删除");
        assert!(!wal_path.exists(), "删除成功后 WAL 必须被清除");
        assert!(
            PluginStore::load(state_path.clone())
                .grants("org.example.fresh")
                .is_empty(),
            "重启恢复必须撤销该身份授权"
        );

        // 2) 首次本地安装、无旧备份、commit 前中断（目录被文件句柄占用导致删除失败）：
        //    先撤销授权、保留 WAL、failed_folders 含 fresh 且阻断加载；释放句柄后二次重启成功删除并清 WAL。
        let mut store2 = PluginStore::load(state_path.clone());
        store2
            .set_permission(
                "org.example.fresh",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        write_pkg(&dest_dir, "1.0.0");
        write_first_install_wal();
        assert!(!backup_root.exists());

        #[cfg(windows)]
        let held_file = {
            use std::os::windows::fs::OpenOptionsExt;
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(dest_dir.join("plugin.wasm"))
                .unwrap()
        };
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dest_dir, fs::Permissions::from_mode(0o555)).unwrap();
            fs::set_permissions(&plugin_root, fs::Permissions::from_mode(0o555)).unwrap();
        }

        let sp2 = state_path.clone();
        let failed2 = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                move |identities| {
                    let path = sp2.clone();
                    async move {
                        let mut restarted = PluginStore::load(path);
                        restarted
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap();
        assert!(
            failed2.contains("fresh"),
            "清理失败必须将 fresh 记入 failed_folders，实际: {failed2:?}"
        );
        assert!(
            PluginStore::load(state_path.clone())
                .grants("org.example.fresh")
                .is_empty(),
            "清理失败时也必须先撤销授权（fail-closed）"
        );
        assert!(wal_path.exists(), "清理失败时必须保留 WAL");
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &dest_dir,
                &failed2,
            )
            .unwrap()
            .is_some(),
            "清理失败的未提交目录必须被阻断加载"
        );
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &dest_dir,
                &std::collections::HashSet::new(),
            )
            .unwrap()
            .is_some(),
            "即使不看 failed_folders，保留的未提交 WAL 也必须阻断加载"
        );

        #[cfg(windows)]
        drop(held_file);
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&plugin_root, fs::Permissions::from_mode(0o755)).unwrap();
            fs::set_permissions(&dest_dir, fs::Permissions::from_mode(0o755)).unwrap();
        }

        let sp2_retry = state_path.clone();
        let failed2_retry = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                move |identities| {
                    let path = sp2_retry.clone();
                    async move {
                        let mut restarted = PluginStore::load(path);
                        restarted
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap();
        assert!(failed2_retry.is_empty());
        assert!(!dest_dir.exists(), "释放占用后二次重启必须删除未提交目录");
        assert!(!wal_path.exists(), "二次重启删除成功后 WAL 必须清除");

        // 3) 首次本地安装、无旧备份、commit 后、清 WAL 前中断：
        //    owners.json 已有归属（commit_seq == 1），重启恢复判定已提交，不删除目录、清 WAL 并放行加载。
        fs::write(
            &owners_path,
            serde_json::to_vec(&serde_json::json!({
                "fresh": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "fresh",
                    "id": "org.example.fresh",
                    "source": null,
                    "retained": false,
                    "commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut store3 = PluginStore::load(state_path.clone());
        store3
            .set_permission(
                "org.example.fresh",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        write_pkg(&dest_dir, "1.0.0");
        write_first_install_wal();
        assert!(!backup_root.exists());

        let sp3 = state_path.clone();
        let failed3 = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                move |identities| {
                    let path = sp3.clone();
                    async move {
                        let mut restarted = PluginStore::load(path);
                        restarted
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap();
        assert!(failed3.is_empty());
        assert!(dest_dir.exists(), "已提交的首次安装目录绝不可被删除");
        let kept: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(kept["version"], "1.0.0");
        assert!(!wal_path.exists(), "已提交的残余 WAL 必须被清理");
        assert!(
            PluginStore::load(state_path)
                .grants("org.example.fresh")
                .is_empty()
        );
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &dest_dir,
                &failed3,
            )
            .unwrap()
            .is_none(),
            "已提交目录清理 WAL 后必须正常放行加载"
        );
    }

    #[test]
    fn damaged_backup_recovery_revokes_grants_and_removes_uncommitted_overwrite() {
        let backup_names = [
            "demo",
            #[cfg(windows)]
            "demo-123-456789",
        ];
        for backup_name in backup_names {
            let dir = TestDirectory::new();
            let app_data = dir.0.join("app-data");
            let app_cache = dir.0.join("app-cache");
            let plugin_root = app_data.join("plugins");
            let backup = app_data.join(".astrobox-plugin-backup").join(backup_name);
            let destination = plugin_root.join("demo");
            let plugin_data = app_data.join("plugin-data");
            let wal_path = plugin_data.join("pending-grant-revocations.json");
            let state_path = app_data.join("plugin-state.json");
            let id = "org.example.demo";
            fs::create_dir_all(&plugin_data).unwrap();
            fs::write(
                plugin_data.join("owners.json"),
                serde_json::to_vec(&serde_json::json!({
                    "demo": {
                        "key": "0123456789abcdef0123456789abcdef",
                        "name": "demo", "id": id, "source": "https://example.org/plugins/demo/",
                        "retained": false, "commit_seq": 1
                    }
                }))
                .unwrap(),
            )
            .unwrap();
            let mut store = PluginStore::load(state_path.clone());
            store
                .set_permission(
                    id,
                    permissions::resolve("device").unwrap(),
                    PermissionScope::Remembered,
                    true,
                )
                .unwrap();
            assert!(PluginStore::load(state_path.clone()).check_permission(id, "device", None));

            fs::create_dir_all(&destination).unwrap();
            fs::write(destination.join("manifest.json"), b"invalid JSON").unwrap();
            assert!(
                !pluginsystem::manager::prepare_destination_backup(&destination, &backup).unwrap()
            );
            fs::write(
                &wal_path,
                serde_json::to_vec(&serde_json::json!({
                    "demo": { "identities": ["demo", id], "pre_commit_seq": 1 }
                }))
                .unwrap(),
            )
            .unwrap();
            fs::create_dir(&destination).unwrap();
            fs::write(
                destination.join("manifest.json"),
                serde_json::to_vec(&serde_json::json!({
                    "id": id, "name": "demo", "version": "2.0.0", "description": "demo",
                    "author": "test", "website": "https://example.invalid", "icon": "icon.png",
                    "entry": "plugin.wasm", "wasi_version": 3, "api_level": 4, "permissions": ["device"]
                }))
                .unwrap(),
            )
            .unwrap();
            let entry = destination.join("plugin.wasm");
            fs::write(&entry, b"\0asm\x01\0\0\0").unwrap();

            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let recover = || {
                rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
                    &plugin_root,
                    &app_data,
                    &app_cache,
                    |identities| {
                        let path = state_path.clone();
                        async move {
                            PluginStore::load(path)
                                .revoke_grants_for_identities(&identities)
                                .map_err(anyhow::Error::msg)
                        }
                    },
                ))
                .unwrap()
            };

            #[cfg(windows)]
            if backup_name != "demo" {
                use std::os::windows::fs::OpenOptionsExt;

                let locked = fs::OpenOptions::new()
                    .read(true)
                    .share_mode(0)
                    .open(&entry)
                    .unwrap();
                let failed = recover();
                assert!(failed.contains("demo"));
                assert!(destination.exists());
                assert!(backup.join("manifest.json").is_file());
                assert!(wal_path.is_file());
                assert!(PluginStore::load(state_path.clone()).grants(id).is_empty());
                assert!(
                    pluginsystem::manager::plugin_dir_blocked_after_recovery(
                        &app_data,
                        &app_cache,
                        &destination,
                        &failed,
                    )
                    .unwrap()
                    .is_some()
                );
                drop(locked);
            }

            assert!(recover().is_empty());
            assert!(!destination.exists());
            assert!(!backup.exists());
            assert!(!wal_path.exists());
            assert!(PluginStore::load(state_path).grants(id).is_empty());
        }
    }

    #[test]
    fn overwrite_recovery_revoke_failure_then_retry_preserves_restored_old_package_in_host() {
        let dir = TestDirectory::new();
        let app_data = dir.0.join("app-data");
        let app_cache = dir.0.join("app-cache");
        let plugin_root = app_data.join("plugins");
        let backup_dir = app_data.join(".astrobox-plugin-backup").join("demo");
        let dest_dir = plugin_root.join("demo");
        let plugin_data = app_data.join("plugin-data");
        let owners_path = plugin_data.join("owners.json");
        let wal_path = plugin_data.join("pending-grant-revocations.json");
        let state_path = app_data.join("plugin-state.json");
        fs::create_dir_all(&plugin_data).unwrap();
        fs::create_dir_all(&app_cache).unwrap();

        let write_pkg = |target: &Path, version: &str| {
            fs::create_dir_all(target).unwrap();
            fs::write(
                target.join("manifest.json"),
                serde_json::to_vec(&serde_json::json!({
                    "id": "org.example.demo",
                    "name": "demo",
                    "icon": "icon.png",
                    "version": version,
                    "description": "demo",
                    "author": "test",
                    "website": "https://example.invalid",
                    "entry": "plugin.wasm",
                    "wasi_version": 3,
                    "api_level": 4,
                    "permissions": ["device"]
                }))
                .unwrap(),
            )
            .unwrap();
            fs::write(target.join("plugin.wasm"), b"\0asm\x01\0\0\0").unwrap();
        };

        // 模拟覆盖安装中断现场：
        // - owners.json 登记 1.0.0（commit_seq = 1）
        // - plugin-state.json 中有既有 device 记住授权
        // - backup_dir 为旧包 1.0.0，dest_dir 为未提交新包 2.0.0
        // - WAL 记录 pre_commit_seq = 1
        fs::write(
            &owners_path,
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "key": "0123456789abcdef0123456789abcdef",
                    "name": "demo",
                    "id": "org.example.demo",
                    "source": "https://example.org/plugins/demo/",
                    "retained": false,
                    "commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut store = PluginStore::load(state_path.clone());
        store
            .set_permission(
                "org.example.demo",
                permissions::resolve("device").unwrap(),
                PermissionScope::Remembered,
                true,
            )
            .unwrap();
        assert!(store.check_permission("org.example.demo", "device", None));
        write_pkg(&backup_dir, "1.0.0");
        write_pkg(&dest_dir, "2.0.0");
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({
                "demo": {
                    "identities": ["demo", "org.example.demo"],
                    "pre_commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 第 1 次启动恢复：备份 1.0.0 成功移回 dest_dir，但 revoke_grants 写盘失败（disk full）。
        let err = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                |_identities| async { Err(anyhow::anyhow!("disk full")) },
            ))
            .unwrap_err();
        assert!(err.to_string().contains("disk full"));
        assert!(!backup_dir.exists(), "第 1 次恢复应已移走旧备份目录");
        assert!(dest_dir.exists());
        let restored_v1: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(restored_v1["version"], "1.0.0");
        assert!(wal_path.exists(), "revoke_grants 失败时必须保留 WAL");
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &dest_dir,
                &std::collections::HashSet::new(),
            )
            .unwrap()
            .is_some(),
            "WAL 保留期间必须继续阻断加载"
        );

        // 第 2 次启动恢复（备份目录已不存在）：revoke_grants 成功。
        // 已还原的旧包 1.0.0 必须完好保留，旧授权与 WAL 必须清除，且不再阻断加载。
        let sp = state_path.clone();
        let failed = rt
            .block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                move |identities| {
                    let path = sp.clone();
                    async move {
                        let mut restarted = PluginStore::load(path);
                        restarted
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap();
        assert!(failed.is_empty());
        assert!(dest_dir.exists(), "第 2 次恢复绝不可误删已还原的旧包 1.0.0");
        let preserved_v1: serde_json::Value =
            serde_json::from_slice(&fs::read(dest_dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(preserved_v1["version"], "1.0.0");
        assert!(dest_dir.join("plugin.wasm").is_file());
        assert!(!wal_path.exists(), "第 2 次恢复成功后必须清除 WAL");
        let after = PluginStore::load(state_path);
        assert!(!after.check_permission("org.example.demo", "device", None));
        assert!(after.grants("org.example.demo").is_empty());
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &dest_dir,
                &failed,
            )
            .unwrap()
            .is_none(),
            "第 2 次恢复成功后必须解除阻断放行旧包加载"
        );
    }

    #[test]
    fn renamed_plugin_without_owner_recovery_restores_to_wal_folder_and_revokes_grants() {
        let dir = TestDirectory::new();
        let app_data = dir.0.join("app-data");
        let app_cache = dir.0.join("app-cache");
        let plugin_root = app_data.join("plugins");
        let backup = app_data
            .join(".astrobox-plugin-backup")
            .join("clock-123-456789");
        let destination = plugin_root.join("clock");
        let wrong_destination = plugin_root.join("weather");
        let plugin_data = app_data.join("plugin-data");
        let wal_path = plugin_data.join("pending-grant-revocations.json");
        let state_path = app_data.join("plugin-state.json");
        let id = "org.example.clock";
        fs::create_dir_all(&plugin_data).unwrap();
        fs::create_dir_all(&app_cache).unwrap();

        let write_pkg = |target: &Path, version: &str| {
            fs::create_dir_all(target).unwrap();
            fs::write(
                target.join("manifest.json"),
                serde_json::to_vec(&serde_json::json!({
                    "id": id,
                    "name": "weather",
                    "icon": "icon.png",
                    "version": version,
                    "description": "renamed clock",
                    "author": "test",
                    "website": "https://example.invalid",
                    "entry": "plugin.wasm",
                    "wasi_version": 3,
                    "api_level": 4,
                    "permissions": ["device"]
                }))
                .unwrap(),
            )
            .unwrap();
            fs::write(target.join("plugin.wasm"), b"\0asm\x01\0\0\0").unwrap();
        };

        // 模拟改名插件无 owners.json 登记时的未提交覆盖现场：
        // - 实际安装目录 plugins/clock 放未提交新包 2.0.0
        // - 备份 clock-123-456789 放有效旧包 1.0.0（清单 name 为 "weather"）
        // - WAL 登记在 "clock" 下，owners.json 不存在
        write_pkg(&backup, "1.0.0");
        write_pkg(&destination, "2.0.0");
        fs::write(
            &wal_path,
            serde_json::to_vec(&serde_json::json!({
                "clock": {
                    "identities": ["clock", "weather", id],
                    "pre_commit_seq": 1
                }
            }))
            .unwrap(),
        )
        .unwrap();
        assert!(!plugin_data.join("owners.json").exists());

        let grant_remembered = |path: &Path| {
            let mut store = PluginStore::load(path.to_path_buf());
            store
                .set_permission(
                    id,
                    permissions::resolve("device").unwrap(),
                    PermissionScope::Remembered,
                    true,
                )
                .unwrap();
            assert!(PluginStore::load(path.to_path_buf()).check_permission(id, "device", None));
        };
        grant_remembered(&state_path);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let recover = || {
            rt.block_on(pluginsystem::manager::recover_interrupted_installs_with(
                &plugin_root,
                &app_data,
                &app_cache,
                |identities| {
                    let path = state_path.clone();
                    async move {
                        PluginStore::load(path)
                            .revoke_grants_for_identities(&identities)
                            .map_err(anyhow::Error::msg)
                    }
                },
            ))
            .unwrap()
        };

        // 1) plugins/clock 被占用导致替换失败：保留备份与 WAL、撤销授权、不新建 plugins/weather，且阻断 "clock" 加载。
        #[cfg(windows)]
        let held_file = {
            use std::os::windows::fs::OpenOptionsExt;
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(destination.join("plugin.wasm"))
                .unwrap()
        };
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&destination, fs::Permissions::from_mode(0o555)).unwrap();
            fs::set_permissions(&plugin_root, fs::Permissions::from_mode(0o555)).unwrap();
        }

        let failed_locked = recover();
        assert!(failed_locked.contains("clock"));
        assert!(backup.join("manifest.json").is_file());
        assert!(!wrong_destination.exists());
        assert!(wal_path.is_file());
        let locked_manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(destination.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(locked_manifest["version"], "2.0.0");
        assert!(PluginStore::load(state_path.clone()).grants(id).is_empty());
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &destination,
                &failed_locked,
            )
            .unwrap()
            .is_some()
        );

        #[cfg(windows)]
        drop(held_file);
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&plugin_root, fs::Permissions::from_mode(0o755)).unwrap();
            fs::set_permissions(&destination, fs::Permissions::from_mode(0o755)).unwrap();
        }

        // 2) 解除占用后重启恢复：将有效旧包还原回 plugins/clock（不新建 plugins/weather）、
        //    替换并清除未提交新包、撤销授权并清 WAL，最后放行 "clock" 加载。
        grant_remembered(&state_path);
        let failed_ok = recover();
        assert!(failed_ok.is_empty());
        assert!(!backup.exists());
        assert!(!wrong_destination.exists());
        assert!(!wal_path.exists());
        let restored: serde_json::Value =
            serde_json::from_slice(&fs::read(destination.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(restored["name"], "weather");
        assert_eq!(restored["version"], "1.0.0");
        assert!(destination.join("plugin.wasm").is_file());
        assert!(PluginStore::load(state_path).grants(id).is_empty());
        assert!(
            pluginsystem::manager::plugin_dir_blocked_after_recovery(
                &app_data,
                &app_cache,
                &destination,
                &failed_ok,
            )
            .unwrap()
            .is_none()
        );
    }

    #[test]
    fn remote_kill_switch_persists_rules_and_rejects_rollback() {
        let dir = TestDirectory::new();
        let path = dir.0.join("plugin-state.json");
        let mut store = PluginStore::load(path.clone());
        let rules = serde_json::from_value(serde_json::json!([{
            "id": "clock-rule", "ruleVersion": 8, "enabled": true,
            "matchType": "manifest_id", "matchValue": "org.example.clock",
            "affectedVersions": ["1.0"], "action": "block_install"
        }])).unwrap();
        assert!(store.apply_remote_kill_switch(KillSwitchSnapshot {
            rule_version: 8, fetched_at: 200, rules,
            blocked_ids: ["org.example.clock".to_owned()].into_iter().collect(),
        }).unwrap());
        let mut restarted = PluginStore::load(path);
        assert!(restarted.is_blocked("org.example.clock"));
        assert!(restarted.matches_remote_rule(Some("ORG.EXAMPLE.CLOCK"), None, Some("1.0"), None));
        assert!(!restarted.matches_remote_rule(Some("org.example.clock"), None, Some("1.1"), None));
        assert!(!restarted.apply_remote_kill_switch(KillSwitchSnapshot {
            rule_version: 7, fetched_at: 999, ..KillSwitchSnapshot::default()
        }).unwrap());
        assert!(restarted.is_blocked("org.example.clock"));
        assert!(restarted.apply_remote_kill_switch(KillSwitchSnapshot {
            rule_version: 9, fetched_at: 201, ..KillSwitchSnapshot::default()
        }).unwrap());
        assert!(!restarted.is_blocked("org.example.clock"));
    }
}
