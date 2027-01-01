//! 付费纯插件使用在线授权，免费作品和付费实体包按本次服务端解析结果交付。插件回调返回前暂存任务，收到宿主回执后才让队列执行。
use super::*;
use crate::{paid::DeliverySession, plugin::PaidPlugin};
use pluginsystem::resource_install::ResourceInstallRequest;
use std::sync::LazyLock;

const UNBOUND: &str = "无法核实本次作品的安装授权或最低框架版本，请重新确认安装";
const TTL: Duration = Duration::from_secs(180);

pub(in crate::plugin) struct Grant {
    issued: Instant,
    product: String,
    manifest: Option<String>,
    sha: String,
    link: DeviceLink,
    target: ExactTarget,
    minimum: RuntimeMinRequirement,
    data: Value,
    paid: Option<(PaidPlugin, DeliverySession)>,
    kind: String,
}

static GRANTS: LazyLock<Mutex<HashMap<String, Grant>>> = LazyLock::new(Default::default);

pub(crate) fn revoke_deliveries(session: uuid::Uuid) {
    GRANTS.lock().retain(|_, grant| {
        grant
            .paid
            .as_ref()
            .is_none_or(|(_, binding)| binding.session != session)
    });
    if let Some(queue) = QUEUE.get() {
        let waiting: Vec<_> = queue
            .state
            .lock()
            .records
            .values()
            .filter(|record| {
                record
                    .task
                    .paid
                    .as_ref()
                    .is_some_and(|paid| paid.session.session == session)
            })
            .map(|r| r.task.id.clone())
            .collect();
        for id in waiting {
            queue.cancel(&id, None);
        }
    }
}

pub(super) struct PaidTask {
    pub(super) identity: PaidPlugin,
    pub(super) link: DeviceLink,
    pub(super) session: DeliverySession,
    issued: Instant,
    kind: String,
}

impl PaidTask {
    pub(super) fn verify(&self, task: &Task) -> Result<(), String> {
        if self.issued.elapsed() >= TTL || task.kind != self.kind {
            return Err(UNBOUND.into());
        }
        self.session.verify()?;
        device_transfer::verify_link(&task.addr, Some(&self.link))?;
        self.identity
            .verify(&task.plugin, task.generation.ok_or(UNBOUND)?)
    }
}

pub(crate) fn issue_module_delivery(
    reply: &Value,
    link: DeviceLink,
    device_code: String,
    firmware: &str,
    identity: PaidPlugin,
    session: DeliverySession,
) -> Result<String, String> {
    let minimum = RuntimeMinRequirement::from_authorization(reply).map_err(|_| UNBOUND)?;
    let kind = reply["resource_kind"].as_str().ok_or(UNBOUND)?;
    match kind {
        "canopus_module" => {
            minimum.require_module_revision()?;
        }
        "quickapp" | "watchface" | "native_bin" if minimum == RuntimeMinRequirement::default() => {
            ()
        }
        _ => return Err(UNBOUND.into()),
    }
    if reply["delivery_config_digest"]
        .as_str()
        .is_none_or(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()))
        || session.request["verify_config"] != reply["delivery_config_digest"]
        || session.request["product_id"] != reply["product_id"]
        || session.request["plugin_id"] != reply["plugin_id"]
        || reply["ext"].get("installData").is_none()
        || identity != PaidPlugin::from_reply(reply, identity.generation)?
    {
        return Err(UNBOUND.into());
    }
    let mut grant = Grant::new(
        reply,
        reply["product_id"].as_str().ok_or(UNBOUND)?,
        link,
        device_code,
        firmware,
        minimum,
    )?;
    grant.paid = Some((identity, session));
    let id = uuid::Uuid::new_v4().to_string();
    let mut grants = GRANTS.lock();
    grants.retain(|_, g| g.issued.elapsed() < TTL);
    if grants.len() >= MAX_TASKS {
        return Err("待确认的作品安装过多，请稍后重试".into());
    }
    grants.insert(id.clone(), grant);
    Ok(id)
}

// 前端只提供查询范围，不接收前端提供的版本要求或授权结论。
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ModuleSource {
    Market(String),
    Paid(String),
}

impl Grant {
    fn new(
        reply: &Value,
        product: &str,
        link: DeviceLink,
        device_code: String,
        firmware: &str,
        minimum: RuntimeMinRequirement,
    ) -> Result<Self, String> {
        let sha = reply["plugin_sha256_plain"]
            .as_str()
            .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or(UNBOUND)?;
        Ok(Self {
            issued: Instant::now(),
            product: product.into(),
            manifest: reply["manifest_id"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .map(str::to_owned),
            sha: sha.to_owned(),
            link,
            target: ExactTarget {
                pack: false,
                device_code,
                firmware_version: firmware.into(),
                exact_firmwares: vec![firmware.into()],
            },
            minimum,
            data: reply["ext"]["installData"].clone(),
            kind: reply["resource_kind"].as_str().ok_or(UNBOUND)?.to_string(),
            paid: None,
        })
    }

    fn from_lookup(
        source: &ModuleSource,
        reply: &Value,
        product: &str,
        link: DeviceLink,
        device_code: &str,
        firmware: &str,
    ) -> Result<Self, String> {
        let ext = &reply["ext"];
        let matches = |values: &Value, actual: &str| {
            values
                .as_array()
                .is_some_and(|list| list.iter().any(|v| v == actual))
        };
        let entity = reply["device_code"] == device_code && reply["firmware_version"] == firmware;
        let valid = match source {
            ModuleSource::Market(variant) => {
                let pure = variant == &format!("plugin-delivery:{product}");
                reply["id"] == product
                    && reply["kind"] == "free"
                    && reply["paidProductId"].is_null()
                    && reply["variantId"] == *variant
                    && if pure {
                        ext["hasEntityPackage"] == false
                            && matches(&ext["supportedModels"], device_code)
                            && matches(&ext["exactFirmwares"], firmware)
                    } else {
                        entity
                    }
            }
            ModuleSource::Paid(variant) => {
                !variant.is_empty()
                    && !variant.starts_with("plugin-delivery:")
                    && reply["product_id"] == product
                    && reply["variant_id"] == *variant
                    && ext["hasEntityPackage"] != false
                    && entity
            }
        };
        if !valid
            || reply["resource_kind"] != "canopus_module"
            || ext["pluginId"].as_str().is_none_or(str::is_empty)
            || ext["exactFirmwares"]
                .as_array()
                .is_some_and(|list| !list.is_empty())
                && !matches(&ext["exactFirmwares"], firmware)
        {
            return Err(UNBOUND.into());
        }
        // 服务端必须明确返回 null 才表示无门槛。缺字段、格式错误或零版本均拒绝。
        let runtime = reply.get("min_runtime").ok_or(UNBOUND)?;
        let minimum = RuntimeMinRequirement::from_authorization(reply).map_err(|_| UNBOUND)?;
        if !runtime.is_null() {
            minimum.require_module_revision()?;
        }
        Self::new(reply, product, link, device_code.into(), firmware, minimum)
    }

    fn data_json(&self) -> Result<Value, String> {
        match &self.data {
            Value::String(s) if s.trim().is_empty() => Ok(Value::Null),
            Value::String(s) => serde_json::from_str(s).map_err(|_| UNBOUND.into()),
            value => Ok(value.clone()),
        }
    }

    pub(in crate::plugin) fn inject(
        &self,
        request: &mut ResourceInstallRequest,
        name: &str,
        generation: u64,
    ) -> Result<(), String> {
        let (identity, session) = self.paid.as_ref().ok_or(UNBOUND)?;
        session.verify()?;
        identity.verify(name, generation)?;
        request.data = self.data_json()?.to_string();
        request.validate()
    }

    fn take_paid(id: &str) -> Result<Self, String> {
        GRANTS.lock().remove(id).ok_or_else(|| UNBOUND.into())
    }

    pub(in crate::plugin) async fn resolve(
        app: &AppHandle,
        request: &ResourceInstallRequest,
        link: DeviceLink,
        id: Option<&str>,
        source: Option<ModuleSource>,
    ) -> Result<Self, String> {
        if let Some(id) = id {
            return Self::take_paid(id);
        }
        let source = source.ok_or(UNBOUND)?;
        let info = scheduler::firmware(&link.addr).await?;
        let firmware = current_firmware(&info)?;
        let code = crate::bridge::xiaomi_hardware_device_code(
            info["model"].as_str().unwrap_or_default(),
            info["productDevice"].as_str().unwrap_or_default(),
        )
        .ok_or("无法确认手环型号，请重新连接")?;
        let state = app.state::<crate::bridge::AppState>();
        let product = &request.resource_id;
        let reply = match &source {
            ModuleSource::Market(_) => {
                crate::market::resolve_free_module(&state, product, code, firmware).await?
            }
            ModuleSource::Paid(variant) => {
                if variant.is_empty() || variant.starts_with("plugin-delivery:") {
                    return Err(UNBOUND.into());
                }
                crate::paid::paid_module_manifest(&state, product, variant, code).await?
            }
        };
        device_transfer::verify_link(&link.addr, Some(&link))?;
        Grant::from_lookup(&source, &reply, product, link, code, firmware)
    }
}

// Provider and arbitrary plugin JSON are frontend input, never proof of free delivery.
// LocalFile has its own host-owned staging and extension check.
fn ordinary_request(
    request: &ResourceInstallRequest,
    source: Option<&ModuleSource>,
) -> Result<Value, String> {
    if matches!(
        request.provider.to_ascii_lowercase().as_str(),
        "paid" | "panfangpaid" | "paidplugin" | "panfangpaidplugin"
    ) || matches!(source, Some(ModuleSource::Paid(id)) if id.starts_with("plugin-delivery:"))
    {
        return Err(UNBOUND.into());
    }
    // 自定义字段由插件定义，整体交给服务端与受审参数比对。
    serde_json::from_str(&request.data).map_err(|_| UNBOUND.into())
}

pub(in crate::plugin) async fn check_ordinary(
    app: &AppHandle,
    request: &ResourceInstallRequest,
    source: Option<&ModuleSource>,
    sha: &str,
) -> Result<(), String> {
    let base = crate::paid::service_base(&app.state::<crate::bridge::AppState>())?;
    check_ordinary_at(&base, request, source, sha).await
}

async fn check_ordinary_at(
    base: &str,
    request: &ResourceInstallRequest,
    source: Option<&ModuleSource>,
    sha: &str,
) -> Result<(), String> {
    let data = ordinary_request(request, source)?;
    let response = crate::paid::json_http()
        .map_err(|_| UNBOUND)?
        .post(format!(
            "{}/v1/plugin-install/ordinary",
            base.trim_end_matches('/')
        ))
        .header(
            "X-Panfang-App-Version",
            crate::paid::PLUGIN_RESOURCE_CLIENT_VERSION,
        )
        .timeout(Duration::from_secs(15))
        .json(&json!({"resource_id":request.resource_id,"plugin_sha256":sha,"data":data}))
        .send()
        .await
        .map_err(|_| "无法联网核对作品安装方式")?
        .error_for_status()
        .map_err(|_| UNBOUND)?
        .json::<Value>()
        .await
        .map_err(|_| UNBOUND)?;
    if response["ordinary"] != true || response["resource_id"] != request.resource_id {
        return Err(UNBOUND.into());
    }
    Ok(())
}

type Key = (String, u64, String);
#[derive(Default)]
struct Pending {
    native: bool,
    task: Option<Task>,
    ambiguous: bool,
}
static PENDING: LazyLock<Mutex<HashMap<Key, Pending>>> = LazyLock::new(Default::default);

// Once a runtime received paid data it cannot submit a delayed package as
// an ordinary task. A verified free callback or a staged local file can still run.
#[derive(Default)]
struct RuntimeScope {
    protected: HashMap<String, u64>,
    ordinary: HashMap<(String, u64), Option<String>>,
}
static SCOPES: LazyLock<Mutex<RuntimeScope>> = LazyLock::new(Default::default);

pub(in crate::plugin) struct OrdinaryScope((String, u64));
impl OrdinaryScope {
    pub(in crate::plugin) fn begin(
        plugin: &str,
        generation: u64,
        addr: Option<&str>,
    ) -> Result<Self, String> {
        let key = (plugin.to_owned(), generation);
        let pending = PENDING.lock();
        let mut scopes = SCOPES.lock();
        if pending.keys().any(|k| k.0 == plugin && k.1 == generation)
            || scopes.ordinary.contains_key(&key)
        {
            return Err("该插件正在处理另一个作品，请稍后重试".into());
        }
        scopes
            .ordinary
            .insert(key.clone(), addr.map(scheduler::normalize_device_addr));
        Ok(Self(key))
    }
}
impl Drop for OrdinaryScope {
    fn drop(&mut self) {
        SCOPES.lock().ordinary.remove(&self.0);
    }
}

pub(in crate::plugin) struct Delivery {
    key: Key,
    grant: Grant,
}

impl Delivery {
    pub(in crate::plugin) fn begin(
        grant: Grant,
        request: &ResourceInstallRequest,
        link: DeviceLink,
        plugin: &str,
        manifest: Option<&str>,
        sha: &str,
        generation: u64,
    ) -> Result<Self, String> {
        let data = grant.data_json()?;
        let request_kind = match grant.kind.as_str() {
            "canopus_module" => "canopus",
            "watchface" => "watchface",
            "quickapp" => "quick_app",
            "native_bin" => "other",
            _ => return Err(UNBOUND.into()),
        };
        if grant.issued.elapsed() >= TTL
            || grant.link != link
            || request.provider == "LocalFile"
            || request.resource_type != request_kind
            || grant
                .paid
                .as_ref()
                .is_some_and(|(p, _)| p.generation != generation)
            || request.resource_id != grant.product
            || request.device_addr != link.addr
            || !grant.sha.eq_ignore_ascii_case(sha)
            || grant
                .manifest
                .as_deref()
                .is_some_and(|id| Some(id) != manifest)
            || serde_json::from_str::<Value>(&request.data).ok().as_ref() != Some(&data)
        {
            return Err(UNBOUND.into());
        }
        let key = (
            plugin.to_owned(),
            generation,
            scheduler::normalize_device_addr(&link.addr),
        );
        let mut pending = PENDING.lock();
        let mut scopes = SCOPES.lock();
        if pending.keys().any(|k| k.0 == plugin && k.1 == generation)
            || scopes
                .ordinary
                .contains_key(&(plugin.to_owned(), generation))
        {
            return Err("该插件正在处理另一个作品，请稍后重试".into());
        }
        if grant.paid.is_some() {
            scopes.protected.insert(plugin.to_owned(), generation);
        }
        pending.insert(
            key.clone(),
            Pending {
                native: grant.kind == "native_bin",
                ..Pending::default()
            },
        );
        Ok(Self { key, grant })
    }

    pub(in crate::plugin) fn ambiguous(&self) -> bool {
        PENDING
            .lock()
            .get(&self.key)
            .is_some_and(|entry| entry.ambiguous)
    }

    // 回执编号由宿主按实际回调收集，插件不能自行指定。不能按插件名或设备取“最近一次授权”。
    fn take_task(&self, receipt: Option<&str>) -> Result<Task, String> {
        let mut pending = PENDING.lock();
        let entry = pending.get_mut(&self.key).ok_or(UNBOUND)?;
        let expected = match self.grant.kind.as_str() {
            "canopus_module" => "canopus",
            kind => kind,
        };
        if entry.ambiguous
            || entry
                .task
                .as_ref()
                .is_none_or(|t| Some(t.id.as_str()) != receipt || t.kind != expected)
        {
            return Err(UNBOUND.into());
        }
        let mut task = entry.task.take().ok_or(UNBOUND)?;
        task.paid = self.grant.paid.clone().map(|(identity, session)| PaidTask {
            identity,
            session,
            link: self.grant.link.clone(),
            issued: self.grant.issued,
            kind: expected.to_owned(),
        });
        task.module_minimum = Some(self.grant.minimum);
        task.firmware = Some(self.grant.target.clone());
        Ok(task)
    }

    pub(in crate::plugin) fn commit(self, receipt: Option<&str>) -> Result<(), String> {
        let queue = QUEUE.get().ok_or("可信安装队列未初始化")?;
        device_transfer::verify_link(&self.grant.link.addr, Some(&self.grant.link))
            .map_err(|_| "设备连接已变化，请重新确认安装")?;
        let task = self
            .take_task(receipt)
            .map_err(|_| "安装结果待确认，请在手表上核对")?;
        let path = task.path.clone();
        if let Err(error) = verify_paid(&task).and_then(|_| queue.enqueue(task)) {
            if let Some(path) = path {
                let _ = std::fs::remove_file(path);
            }
            return Err(error);
        }
        Ok(())
    }
}

impl Drop for Delivery {
    fn drop(&mut self) {
        let task = PENDING
            .lock()
            .remove(&self.key)
            .and_then(|entry| entry.task);
        if let Some(task) = task {
            remove_task_file(&task);
        }
    }
}

#[cfg(test)]
fn stage(task: Task) -> Result<String, String> {
    stage_or(task, |_| Err(UNBOUND.into()))
}

pub(super) fn stage_or(
    mut task: Task,
    ordinary: impl FnOnce(Task) -> Result<String, String>,
) -> Result<String, String> {
    let key = (
        task.plugin.clone(),
        task.generation.ok_or(UNBOUND)?,
        scheduler::normalize_device_addr(&task.addr),
    );
    let mut pending = PENDING.lock();
    let Some(entry) = pending.get_mut(&key) else {
        if task.kind == "canopus" || pending.keys().any(|k| k.0 == key.0 && k.1 == key.1) {
            return Err(UNBOUND.into());
        }
        {
            let scopes = SCOPES.lock();
            match scopes.ordinary.get(&(key.0.clone(), key.1)) {
                Some(Some(addr)) if addr != &key.2 => return Err(UNBOUND.into()),
                None if scopes.protected.get(&key.0) == Some(&key.1) => return Err(UNBOUND.into()),
                _ => {}
            }
        }
        drop(pending);
        return ordinary(task);
    };
    if entry.task.is_some() {
        entry.ambiguous = true;
        return Err("安装结果待确认，请在手表上核对".into());
    }
    // The plugin ABI has one .bin transport. Restore the host-authorized category
    // at the staging boundary and verify the actual payload before device writes.
    if entry.native && task.kind == "watchface" {
        task.kind = "native_bin".into();
    }
    let id = task.id.clone();
    entry.task = Some(task);
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link() -> DeviceLink {
        DeviceLink {
            addr: "module-test".into(),
            connection_generation: 7,
        }
    }

    fn session() -> DeliverySession {
        DeliverySession {
            session: uuid::Uuid::new_v4(),
            request: json!({
                "product_id":"demo-work","plugin_id":"market-id","verify_config":"cd".repeat(32)
            }),
        }
    }

    fn issue(minimum: Value) -> Result<String, String> {
        let reply = json!({
            "resource_kind":"canopus_module","plugin_id":"market-id","plugin_name":"demo-plugin","plugin_version_id":"v1","plugin_version":"1",
            "product_id":"demo-work", "plugin_sha256_plain":"ab".repeat(32), "manifest_id":"demo.id","delivery_config_digest":"cd".repeat(32),
            "min_runtime": minimum, "ext":{"installData":{"sku":"demo"}}
        });
        issue_module_delivery(
            &reply,
            link(),
            "xmb10p".into(),
            "1.2.3",
            PaidPlugin::from_reply(&reply, 12)?,
            session(),
        )
    }

    fn request() -> ResourceInstallRequest {
        serde_json::from_value(json!({
            "requestId":"request", "provider":"market", "resourceId":"demo-work", "resourceName":"demo",
            "resourceType":"canopus", "deviceAddr":"module-test", "version":"1", "downloadKey":"xmb10p",
            "data":r#"{"sku":"demo"}"#,
        }))
        .unwrap()
    }

    fn package(generation: u64) -> QueuePackage {
        QueuePackage {
            authorization: WriteAuthorization::capture(
                "demo-plugin".into(),
                generation,
                "queue",
                json!({}),
            ),
            addr: link().addr,
            name: "模块".into(),
            kind: "canopus".into(),
            path: std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()),
            watchface_id: None,
            package_name: None,
        }
    }

    async fn probe(revision: u32) -> Result<corelib::device::canopus::CanopusDeviceInfo, String> {
        Ok(serde_json::from_value(json!({
            "frameworkRevision":revision, "safeMode":false, "safeModeReason":0, "moduleCount":0,
            "errorCode":0, "flags":0, "scanSummary":0, "targetId":"band"
        }))
        .unwrap())
    }

    fn free_module(minimum: Value) -> Value {
        json!({
            "id":"demo-work", "kind":"free", "variantId":"plugin-delivery:demo-work",
            "resource_kind":"canopus_module", "plugin_sha256_plain":"ab".repeat(32),
            "min_runtime":minimum,
            "ext":{"pluginId":"remote-id", "hasEntityPackage":false, "installData":{"sku":"demo"},
                "supportedModels":["xmb10p"], "exactFirmwares":["1.2.3"]}
        })
    }

    fn lookup(source: &ModuleSource, reply: &Value) -> Result<Grant, String> {
        Grant::from_lookup(source, reply, "demo-work", link(), "xmb10p", "1.2.3")
    }

    async fn queued_minimum(grant: Grant, generation: u64) -> RuntimeMinRequirement {
        let delivery = Delivery::begin(
            grant,
            &request(),
            link(),
            "demo-plugin",
            None,
            &"ab".repeat(32),
            generation,
        )
        .unwrap();
        let receipt = enqueue_plugin_package(package(generation), stage)
            .await
            .unwrap();
        let task = delivery.take_task(Some(&receipt)).unwrap();
        assert_eq!(task.firmware.as_ref().unwrap().firmware_version, "1.2.3");
        task.plugin_module_minimum().unwrap()
    }

    #[tokio::test]
    async fn free_plugin_rechecks_bound_minimum_and_allows_explicitly_unrestricted_modules() {
        let source = ModuleSource::Market("plugin-delivery:demo-work".into());
        let mut reply = free_module(json!({"canopusFrameworkRevision":3}));
        let minimum = queued_minimum(lookup(&source, &reply).unwrap(), 21).await;
        resources::recheck_manager_with(None, minimum, probe(3))
            .await
            .unwrap();
        assert!(
            resources::recheck_manager_with(None, minimum, probe(2))
                .await
                .is_err()
        );
        reply["min_runtime"] = Value::Null;
        let none = queued_minimum(lookup(&source, &reply).unwrap(), 21).await;
        assert_eq!(none, RuntimeMinRequirement::default());
        resources::recheck_manager_with(None, none, probe(1))
            .await
            .unwrap();
        assert!(
            resources::recheck_manager_with(None, none, async { Err("设备未响应".into()) })
                .await
                .is_err()
        );
        reply.as_object_mut().unwrap().remove("min_runtime");
        assert!(lookup(&source, &reply).is_err());
        reply["min_runtime"] = json!({"canopusFrameworkRevision":0});
        assert!(lookup(&source, &reply).is_err());
    }

    #[tokio::test]
    async fn entity_plugin_takeovers_bind_the_selected_free_or_owned_slot() {
        for source in [
            ModuleSource::Market("slot".into()),
            ModuleSource::Paid("slot".into()),
        ] {
            let mut reply = free_module(json!({"canopusFrameworkRevision":4}));
            reply["ext"]
                .as_object_mut()
                .unwrap()
                .remove("hasEntityPackage");
            reply["device_code"] = json!("xmb10p");
            reply["firmware_version"] = json!("1.2.3");
            match source {
                ModuleSource::Market(_) => reply["variantId"] = json!("slot"),
                ModuleSource::Paid(_) => {
                    reply["product_id"] = json!("demo-work");
                    reply["variant_id"] = json!("slot");
                }
            }
            let minimum = queued_minimum(lookup(&source, &reply).unwrap(), 22).await;
            resources::recheck_manager_with(None, minimum, probe(4))
                .await
                .unwrap();
            assert!(
                resources::recheck_manager_with(None, minimum, probe(3))
                    .await
                    .is_err()
            );
            reply["firmware_version"] = json!("1.2.4");
            assert!(lookup(&source, &reply).is_err());
        }
    }

    #[test]
    fn paid_pure_module_cannot_substitute_catalogue_or_manifest_for_online_grant() {
        assert!(Grant::take_paid("missing").is_err());
        let mut reply = free_module(json!({"canopusFrameworkRevision":3}));
        reply["kind"] = json!("paid");
        reply["product_id"] = json!("demo-work");
        reply["variant_id"] = json!("plugin-delivery:demo-work");
        reply["device_code"] = json!("xmb10p");
        reply["firmware_version"] = json!("1.2.3");
        for source in [
            ModuleSource::Market("plugin-delivery:demo-work".into()),
            ModuleSource::Paid("plugin-delivery:demo-work".into()),
            ModuleSource::Paid("slot".into()),
        ] {
            assert!(lookup(&source, &reply).is_err());
        }
    }

    async fn ordinary_market_result(
        resource: &str,
        status: &str,
        response: Value,
    ) -> Result<(), String> {
        use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
        use tokio::net::TcpListener;

        let mut req = request();
        req.resource_type = "watchface".into();
        req.provider = "PanfangMarket".into();
        req.resource_id = resource.into();
        let data = json!({"paid":false,"isPaid":false,"paidProductId":"","productId":"",
            "product_id":"","requiresOnlineAuthorization":false,"settings":{"color":"blue"}});
        req.data = data.to_string();
        let sha = "ab".repeat(32);
        let expected = json!({"resource_id":resource,"plugin_sha256":sha,"data":data});
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let body = response.to_string();
        let reply = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let server = async {
            let (stream, _) = listener.accept().await.unwrap();
            let mut reader = BufReader::new(stream);
            let mut length = None;
            let mut headers = (&mut reader).lines();
            while let Some(line) = headers.next_line().await.unwrap() {
                let line = line.to_ascii_lowercase();
                if line.is_empty() {
                    break;
                }
                if let Some(size) = line.strip_prefix("content-length:") {
                    length = Some(size.trim().parse::<usize>().unwrap());
                }
            }
            let mut bytes = vec![0; length.unwrap()];
            reader.read_exact(&mut bytes).await.unwrap();
            assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap(), expected);
            reader.get_mut().write_all(reply.as_bytes()).await.unwrap();
        };
        let (result, served) = tokio::join!(
            check_ordinary_at(&base, &req, None, &sha),
            tokio::time::timeout(Duration::from_secs(5), server),
        );
        served.expect("普通集市安装必须交给服务端核验");
        result
    }

    #[tokio::test]
    async fn verified_free_market_install_accepts_empty_custom_product_fields() {
        ordinary_market_result(
            "free",
            "200 OK",
            json!({"ordinary":true,"resource_id":"free"}),
        )
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn paid_pure_plugin_without_grant_is_denied_even_with_free_looking_data() {
        let denied = ordinary_market_result(
            "paid",
            "403 Forbidden",
            json!({"error":"plugin_authorization_required"}),
        )
        .await;
        assert_eq!(denied.unwrap_err(), UNBOUND);
    }

    #[test]
    fn paid_context_without_grant_is_never_ordinary_in_any_category() {
        for kind in ["watchface", "quick_app", "other", "canopus"] {
            let mut req = request();
            req.resource_type = kind.into();
            req.provider = "PanfangPaid".into();
            assert!(ordinary_request(&req, None).is_err());
            req.provider = "PanfangMarket".into();
            assert!(
                ordinary_request(
                    &req,
                    Some(&ModuleSource::Paid("plugin-delivery:demo-work".into()))
                )
                .is_err()
            );
            assert!(Grant::take_paid("not-an-issued-grant").is_err());
        }
    }

    #[test]
    fn revoking_a_session_invalidates_only_its_unspent_grants() {
        let grant = || issue(json!({"canopusFrameworkRevision":3})).unwrap();
        let first = grant();
        let second = grant();
        let session = GRANTS.lock()[&first].paid.as_ref().unwrap().1.session;
        revoke_deliveries(session);
        assert!(Grant::take_paid(&first).is_err());
        assert!(Grant::take_paid(&second).is_ok());
    }

    #[tokio::test]
    async fn paid_runtime_cannot_enqueue_late_but_free_and_local_callbacks_still_work() {
        let plugin = "scope-test";
        let enqueue = |kind: &'static str| async move {
            let mut pkg = package(27);
            pkg.authorization = WriteAuthorization::capture(plugin.into(), 27, "queue", json!({}));
            enqueue_plugin_package(pkg, |mut task| {
                task.kind = kind.into();
                stage_or(task, |task| Ok(task.id))
            })
            .await
        };
        assert!(enqueue("watchface").await.is_ok());
        SCOPES.lock().protected.insert(plugin.into(), 27);
        for kind in ["watchface", "native_bin", "quickapp", "canopus"] {
            assert!(enqueue(kind).await.is_err());
        }
        for addr in [Some("module-test"), None] {
            let ordinary = OrdinaryScope::begin(plugin, 27, addr).unwrap();
            assert!(enqueue("watchface").await.is_ok());
            assert!(enqueue("quickapp").await.is_ok());
            drop(ordinary);
            assert!(enqueue("watchface").await.is_err());
        }
        SCOPES.lock().protected.remove(plugin);
    }

    #[test]
    fn missing_or_invalid_minimum_cannot_issue_a_module_delivery() {
        for minimum in [
            Value::Null,
            json!({}),
            json!({"coronaVersion":7}),
            json!({"canopusFrameworkRevision":0}),
            json!({"canopusFrameworkRevision":"3"}),
        ] {
            assert!(issue(minimum).unwrap_err().contains("最低框架版本"));
        }
    }

    #[tokio::test]
    async fn only_the_authorized_callback_task_rechecks_the_live_framework_before_writing() {
        let grant = || issue(json!({"canopusFrameworkRevision":3})).unwrap();
        let begin = |id: &str, req: &ResourceInstallRequest, link, sha: &str| {
            let grant = Grant::take_paid(id)?;
            Delivery::begin(grant, req, link, "demo-plugin", Some("demo.id"), sha, 12)
        };
        let sha = "ab".repeat(32);
        let mut other = request();
        other.resource_id = "another".into();
        assert!(begin(&grant(), &other, link(), &sha).is_err());
        assert!(begin(&grant(), &request(), link(), &"cd".repeat(32)).is_err());
        assert!(
            begin(
                &grant(),
                &request(),
                DeviceLink {
                    connection_generation: 8,
                    ..link()
                },
                &sha
            )
            .is_err()
        );
        assert!(enqueue_plugin_package(package(12), stage).await.is_err());
        let id = grant();
        let delivery = begin(&id, &request(), link(), &sha).unwrap();
        assert!(begin(&id, &request(), link(), &sha).is_err());
        assert!(enqueue_plugin_package(package(11), stage).await.is_err());
        let receipt = enqueue_plugin_package(package(12), |task| {
            assert!(task.plugin_module_minimum().is_err());
            stage(task)
        })
        .await
        .unwrap();
        assert!(delivery.take_task(None).is_err());
        assert!(delivery.take_task(Some("another-receipt")).is_err());
        let task = delivery.take_task(Some(&receipt)).unwrap();
        drop(delivery);
        assert_eq!(task.firmware.as_ref().unwrap().firmware_version, "1.2.3");
        let minimum = task.plugin_module_minimum().unwrap();
        resources::recheck_manager_with(None, minimum, probe(3))
            .await
            .unwrap();
        assert!(
            resources::recheck_manager_with(None, minimum, probe(2))
                .await
                .unwrap_err()
                .contains("扩展管理器版本过低")
        );
        assert!(
            resources::recheck_manager_with(None, minimum, async { Err("设备未响应".into()) })
                .await
                .is_err()
        );
        assert!(begin(&id, &request(), link(), &sha).is_err());
        assert!(enqueue_plugin_package(package(12), stage).await.is_err());
    }

    #[tokio::test]
    async fn paid_grants_bind_each_resource_to_its_only_trusted_task() {
        for (kind, request_kind, queue_kind) in [
            ("native_bin", "other", "watchface"),
            ("watchface", "watchface", "watchface"),
            ("quickapp", "quick_app", "quickapp"),
            ("canopus_module", "canopus", "canopus"),
        ] {
            let mut reply = json!({
                "product_id":"demo-work", "resource_kind":kind,"plugin_id":"market-id","plugin_name":"demo-plugin",
                "plugin_version_id":"revision","plugin_version":"1","plugin_sha256_plain":"ab".repeat(32),
                "manifest_id":"demo.id","delivery_config_digest":"cd".repeat(32),"min_runtime":null,"ext":{"installData":{"sku":"demo"}}
            });
            if kind == "canopus_module" {
                reply["min_runtime"] = json!({"canopusFrameworkRevision":3});
            }
            let identity = PaidPlugin::from_reply(&reply, 84).unwrap();
            let sha = "ab".repeat(32);
            assert!(identity.matches(Some("demo.id"), "1", Some(&sha), 84));
            assert!(!identity.matches(Some("demo.id"), "1", None, 84));
            assert!(!identity.matches(Some("demo.id"), "1", Some(&"bc".repeat(32)), 84));
            assert!(!identity.matches(Some("other"), "1", Some(&sha), 84));
            assert!(!identity.matches(Some("demo.id"), "2", Some(&sha), 84));
            assert!(!identity.matches(Some("demo.id"), "1", Some(&sha), 85));
            for duplicate in [false, true] {
                let id = issue_module_delivery(
                    &reply,
                    link(),
                    "xmb10p".into(),
                    "1.2.3",
                    identity.clone(),
                    session(),
                )
                .unwrap();
                let grant = Grant::take_paid(&id).unwrap();
                assert!(Grant::take_paid(&id).is_err());
                let mut req = request();
                req.resource_type = request_kind.into();
                let delivery = Delivery::begin(
                    grant,
                    &req,
                    link(),
                    "demo-plugin",
                    Some("demo.id"),
                    &sha,
                    84,
                )
                .unwrap();
                let receipt = enqueue_plugin_package(package(84), |mut task| {
                    task.kind = queue_kind.into();
                    stage(task)
                })
                .await
                .unwrap();
                assert!(delivery.take_task(None).is_err());
                if duplicate {
                    assert!(enqueue_plugin_package(package(84), stage).await.is_err());
                    assert!(delivery.take_task(Some(&receipt)).is_err());
                } else {
                    let task = delivery.take_task(Some(&receipt)).unwrap();
                    assert_eq!(
                        task.kind,
                        if kind == "native_bin" {
                            kind
                        } else {
                            queue_kind
                        }
                    );
                    assert_eq!(task.paid.unwrap().identity, identity);
                    assert_eq!(task.firmware.unwrap().device_code, "xmb10p");
                }
            }
        }
    }
}
