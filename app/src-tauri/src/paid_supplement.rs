//! 付费素材只经过本进程与指定小米快应用。前端只接收阶段、进度和最终状态。
use crate::{bridge::AppState, paid, plugin};
use base64::{Engine, engine::general_purpose::STANDARD};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::time::Duration;
use tauri::Emitter;
use tokio::sync::{broadcast, watch};
use x25519_dalek::StaticSecret;
use zeroize::{Zeroize, Zeroizing};

const PROTOCOL: &str = "panfang.supplement.v1";
const LIMIT: usize = 128 * 1024 * 1024;
const CHUNK: usize = 2560;
const INVALID: &str = "素材或配套插件已变更，请刷新作品";
const NETWORK: &str = "无法联网核对素材，请稍后重试";
const LOST: &str = "设备已断开，请重连后复核";
const REVOKED: &str = "权益失效，请同步已购资源";
const CANCELLED: &str = "已取消，可重新补传";
const TIMEOUT: &str = "手表未响应，请打开配套快应用后重试";
const CORRUPT: &str = "素材校验失败，请重新补传";
const AUTHORIZE: &str = "/v1/supplement/authorize";
type Result<T> = std::result::Result<T, String>;

fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| INVALID.into())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Selection {
    product_id: String,
    variant_id: String,
    asset_id: String,
    sha256_plain: String,
    plugin_id: String,
}

impl Selection {
    fn verify(&self, meta: &Value) -> Result<usize> {
        let size = meta["size_plain"]
            .as_u64()
            .filter(|n| *n > 0 && *n <= LIMIT as u64)
            .ok_or(INVALID)?;
        if meta["ok"] != true
            || field(meta, "product_id")? != self.product_id
            || field(meta, "variant_id")? != self.variant_id
            || field(meta, "asset_id")? != self.asset_id
            || field(meta, "plugin_id")? != self.plugin_id
            || field(meta, "sha256_plain")? != self.sha256_plain
            || self.sha256_plain.len() != 64
            || !self.sha256_plain.bytes().all(|b| b.is_ascii_hexdigit())
            || meta["protocol_version"] != PROTOCOL
            || meta["version_id"].as_i64().is_none_or(|id| id <= 0)
            || field(meta, "review_revision").is_err()
        {
            return Err(INVALID.into());
        }
        for key in [
            "target_package",
            "file_name",
            "format",
            "plugin_name",
            "plugin_version",
            "delivery_config_digest",
            "plugin_version_id",
            "plugin_sha256_plain",
        ] {
            field(meta, key)?;
        }
        Ok(size as usize)
    }
}

trait Channel {
    fn check(&self) -> Result<()>;
    async fn authorize(&mut self, permit: Option<&str>) -> Result<Value>;
    async fn bind(&mut self, meta: &Value) -> Result<()>;
    async fn download(&mut self, ticket: &str, size: usize) -> Result<Vec<u8>>;
    async fn refresh_receiver(&self) -> Result<()>;
    async fn send(&mut self, package: &str, bytes: Zeroizing<Vec<u8>>) -> Result<()>;
    async fn receive(&mut self, package: &str) -> Result<Value>;
    fn progress(&self, stage: &str, percent: usize);
}

struct Plain(Vec<u8>);
#[cfg(test)]
thread_local! { static WIPES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }
impl Drop for Plain {
    fn drop(&mut self) {
        self.0.as_mut_slice().zeroize();
        #[cfg(test)]
        if self.0.iter().all(|b| *b == 0) {
            WIPES.with(|n| n.set(n.get() + 1));
        }
    }
}

fn decrypt(secret: &StaticSecret, meta: &Value, cipher: Vec<u8>, size: usize) -> Result<Plain> {
    if cipher.len() != size + 16 || paid::sha256_hex(&cipher) != field(meta, "sha256_cipher")? {
        return Err(CORRUPT.into());
    }
    let plain = Plain(
        paid::unwrap_and_decrypt_owned(
            secret,
            &meta["key_wrap"],
            field(meta, "file_nonce")?,
            cipher,
        )
        .map_err(|_| CORRUPT)?,
    );
    if plain.0.len() != size || paid::sha256_hex(&plain.0) != field(meta, "sha256_plain")? {
        return Err(CORRUPT.into());
    }
    Ok(plain)
}

struct Transfer<'a> {
    task: &'a str,
    selection: &'a Selection,
    final_sent: bool,
}

impl Transfer<'_> {
    // 所有答复必须来自相同的快应用和设备，且逐项回显本轮请求标识。忽略迟到的其他任务回执。
    async fn exchange(
        &mut self,
        io: &mut impl Channel,
        package: &str,
        kind: &str,
        seq: usize,
        total: usize,
        extra: Value,
        data: Option<&[u8]>,
    ) -> Result<Value> {
        let mut req = json!({"protocol": PROTOCOL, "taskId": self.task, "type": kind,
            "assetId": self.selection.asset_id, "sha256Plain": self.selection.sha256_plain,
            "seq": seq, "total": total});
        req.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        // 不把分片放入可复制的 JSON 树。编码后的传输帧直接移交给小米发送队列。
        let mut bytes = Zeroizing::new(Vec::with_capacity(4096));
        serde_json::to_writer(&mut *bytes, &req).map_err(|_| INVALID)?;
        if let Some(chunk) = data {
            // Reject before appending sensitive bytes so the backing allocation never grows.
            if bytes.len() + chunk.len().div_ceil(3) * 4 + 10 > 4096 {
                return Err(INVALID.into());
            }
            bytes.pop();
            bytes.extend_from_slice(b",\"data\":\"");
            let start = bytes.len();
            bytes.resize(start + chunk.len().div_ceil(3) * 4, 0);
            STANDARD
                .encode_slice(chunk, &mut bytes[start..])
                .map_err(|_| INVALID)?;
            bytes.extend_from_slice(b"\"}");
        }
        if bytes.len() > 4096 {
            return Err(INVALID.into());
        }
        io.check()?;
        tokio::time::timeout(Duration::from_secs(10), io.send(package, bytes))
            .await
            .map_err(|_| TIMEOUT)??;
        if kind == "chunk" && seq + 1 == total {
            self.final_sent = true;
            io.progress("waiting", 100);
        }
        tokio::time::timeout(
            if cfg!(test) {
                Duration::from_millis(25)
            } else {
                Duration::from_secs(if kind == "commit" { 30 } else { 12 })
            },
            async {
                loop {
                    let ack = io.receive(package).await?;
                    if ack["taskId"] != self.task || ack["type"] != kind || ack["seq"] != seq {
                        continue;
                    }
                    io.check()?;
                    if ack["protocol"] != PROTOCOL
                        || ack["assetId"] != self.selection.asset_id
                        || ack["sha256Plain"] != self.selection.sha256_plain
                        || ack["ok"] != true
                    {
                        return Err("手表未通过素材校验，请检查配套快应用".into());
                    }
                    return Ok(ack);
                }
            },
        )
        .await
        .map_err(|_| TIMEOUT)?
    }

    async fn run(
        &mut self,
        io: &mut impl Channel,
        secret: &StaticSecret,
        addr: &str,
    ) -> Result<()> {
        io.check()?;
        io.progress("checking", 0);
        let prepared = io.authorize(None).await?;
        let size = self.selection.verify(&prepared)?;
        io.bind(&prepared).await?;
        io.check()?;
        let meta = io
            .authorize(Some(field(&prepared, "delivery_permit")?))
            .await?;
        self.selection.verify(&meta)?;
        for key in [
            "version_id",
            "target_package",
            "protocol_version",
            "file_name",
            "format",
            "size_plain",
            "plugin_version_id",
            "plugin_version",
            "plugin_sha256_plain",
            "manifest_id",
            "plugin_name",
            "review_revision",
            "delivery_config_digest",
        ] {
            if meta[key] != prepared[key] {
                return Err(INVALID.into());
            }
        }
        io.check()?;
        let cipher = io
            .download(field(&meta, "download_ticket")?, size + 16)
            .await?;
        io.check()?;
        let plain = decrypt(secret, &meta, cipher, size)?;
        let _lock = plugin::device_transfer_lock(addr)
            .try_lock_owned()
            .map_err(|_| "设备正在传输，请稍后重试")?;
        let _busy = crate::conn::busy_guard();
        io.check()?;
        io.refresh_receiver().await?;
        let package = field(&meta, "target_package")?;
        let total = size.div_ceil(CHUNK);
        let status = self
            .exchange(
                io,
                package,
                "status",
                0,
                total,
                json!({"sizePlain":size,"format":meta["format"],"fileName":meta["file_name"]}),
                None,
            )
            .await?;
        if status["applied"] == true {
            return Ok(());
        }
        if status["applied"] != false {
            return Err(INVALID.into());
        }
        if status["freeBytes"].as_u64().is_none_or(|n| n < size as u64) {
            return Err("请检查手表剩余空间".into());
        }
        for (seq, chunk) in plain.0.chunks(CHUNK).enumerate() {
            io.progress("sending", seq * 100 / total);
            self.exchange(io, package, "chunk", seq, total, json!({}), Some(chunk))
                .await?;
        }
        let ack = self
            .exchange(io, package, "commit", total, total, json!({}), None)
            .await?;
        if ack["applied"] != true {
            return Err(TIMEOUT.into());
        }
        Ok(())
    }

    async fn execute(
        &mut self,
        io: &mut impl Channel,
        secret: &StaticSecret,
        addr: &str,
        mut cancel: watch::Receiver<bool>,
    ) -> Result<Value> {
        let result = tokio::select! {
            biased;
            _ = cancel.wait_for(|stop| *stop) => Err(CANCELLED.into()),
            result = self.run(io, secret, addr) => result,
        };
        match result {
            Ok(()) => Ok(json!({"confirmed":true,"unconfirmed":false})),
            Err(_) if self.final_sent => Ok(json!({"confirmed":false,"unconfirmed":true})),
            Err(e) => Err(e),
        }
    }
}

fn authorization_request(selection: &Selection, public: &str, mut device: Value) -> Value {
    device["product_id"] = json!(selection.product_id);
    device["variant_id"] = json!(selection.variant_id);
    device["asset_id"] = json!(selection.asset_id);
    device["device_public_key"] = json!(public);
    device["prepare_only"] = json!(true);
    device
}

struct Live<'a> {
    window: &'a tauri::WebviewWindow,
    state: &'a AppState,
    task: &'a str,
    link: pluginsystem::device_transfer::DeviceLink,
    started: std::time::Instant,
    base: String,
    token: String,
    request: Value,
    plugin: Option<plugin::PaidPlugin>,
    cancel: watch::Receiver<bool>,
    events: broadcast::Receiver<corelib::events::CoreEvent>,
}

impl Live<'_> {
    fn request(&self, path: &str, method: reqwest::Method) -> Result<reqwest::RequestBuilder> {
        Ok(paid::http()
            .map_err(|_| NETWORK)?
            .request(method, format!("{}{path}", self.base.trim_end_matches('/')))
            .header(
                "X-Panfang-App-Version",
                paid::PLUGIN_RESOURCE_CLIENT_VERSION,
            )
            .bearer_auth(&self.token))
    }

    async fn post_authorization(&self) -> Result<reqwest::Response> {
        self.request(AUTHORIZE, reqwest::Method::POST)?
            .json(&self.request)
            .timeout(Duration::from_secs(25))
            .send()
            .await
            .map_err(|_| NETWORK.into())
    }

    fn connected(&self) -> Result<()> {
        if *self.cancel.borrow() {
            return Err(CANCELLED.into());
        }
        let supervisor = crate::conn::get().ok_or(LOST)?;
        if supervisor.plugin_link(&self.link.addr).as_ref() != Ok(&self.link)
            || supervisor.install_link_started_at() != Some(self.started)
        {
            return Err(LOST.into());
        }
        if !paid::with_ctx(self.state, |c| {
            Ok(c.base == self.base
                && c.token() == Some(&self.token)
                && self.request["device_fp"] == c.fp)
        })
        .map_err(|_| REVOKED)?
        {
            return Err("账号已变化，请重新核对权益".into());
        }
        Ok(())
    }
}

async fn denial(response: reqwest::Response) -> &'static str {
    let body = response.json::<Value>().await.unwrap_or_default();
    match body["error"].as_str() {
        Some("device_mismatch" | "wearable_required") => LOST,
        Some("supplement_unavailable") => INVALID,
        Some("supplement_ticket_invalid") => "下载许可已过期，请重新补传",
        Some("client_upgrade_required") => "请先更新盘坊",
        _ => REVOKED,
    }
}

impl Channel for Live<'_> {
    fn check(&self) -> Result<()> {
        self.connected()?;
        if let Some(identity) = &self.plugin {
            identity.active()?;
        }
        Ok(())
    }

    async fn authorize(&mut self, permit: Option<&str>) -> Result<Value> {
        self.request["prepare_only"] = json!(permit.is_none());
        self.request["delivery_permit"] = json!(permit);
        let response = self.post_authorization().await?;
        if matches!(response.status().as_u16(), 401 | 403 | 410) {
            return Err(denial(response).await.into());
        }
        paid::read_download_authorization(response, AUTHORIZE)
            .await
            .map_err(|_| NETWORK.into())
    }

    async fn bind(&mut self, meta: &Value) -> Result<()> {
        self.plugin = Some(plugin::PaidPlugin::capture_supplement(meta).await?);
        Ok(())
    }

    async fn download(&mut self, ticket: &str, size: usize) -> Result<Vec<u8>> {
        let mut response = self
            .request("/v1/supplement/download", reqwest::Method::GET)?
            .query(&[("ticket", ticket)])
            .send()
            .await
            .map_err(|_| NETWORK)?;
        if matches!(response.status().as_u16(), 401 | 403 | 410) {
            return Err(denial(response).await.into());
        }
        if !response.status().is_success() {
            return Err(NETWORK.into());
        }
        let mut bytes = Vec::with_capacity(size);
        while let Some(chunk) = response.chunk().await.map_err(|_| NETWORK)? {
            self.connected()?;
            if bytes.len() + chunk.len() > size {
                return Err(CORRUPT.into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }

    async fn refresh_receiver(&self) -> Result<()> {
        // 重连或刚安装完本体时，底层快应用列表可能还没有目标包的签名。
        tokio::time::timeout(
            Duration::from_secs(15),
            corelib::device::resource::request_quick_app_list_json(self.link.addr.clone()),
        )
        .await
        .map_err(|_| TIMEOUT)?
        .map_err(|_| "无法读取手表应用，请重连后复核")?;
        self.check()
    }

    async fn send(&mut self, package: &str, bytes: Zeroizing<Vec<u8>>) -> Result<()> {
        corelib::device::thirdparty_app::send_encrypted_message(
            self.link.addr.clone(),
            package.to_owned(),
            bytes,
        )
        .await
        .map_err(|_| "请打开手表上的配套快应用后重试".into())
    }

    async fn receive(&mut self, package: &str) -> Result<Value> {
        loop {
            self.connected()?;
            let event = tokio::select! {
                event = self.events.recv() => event,
                _ = tokio::time::sleep(Duration::from_millis(300)) => continue,
            };
            match event {
                Ok(corelib::events::CoreEvent::InterconnectMessage(msg))
                    if msg.pkg_name == package
                        && plugin::normalize_device_addr(&msg.device_addr)
                            == plugin::normalize_device_addr(&self.link.addr)
                        && msg.payload.len() <= 4096 =>
                {
                    if let Ok(envelope) = serde_json::from_slice::<Value>(&msg.payload) {
                        if let Some(inner) = envelope["msg"].as_str() {
                            if let Ok(ack) = serde_json::from_str(inner) {
                                return Ok(ack);
                            }
                        } else {
                            return Ok(envelope);
                        }
                    }
                }
                Err(broadcast::error::RecvError::Closed) => return Err(LOST.into()),
                _ => continue,
            }
        }
    }

    fn progress(&self, stage: &str, percent: usize) {
        let _ = self.window.emit(
            "paid-supplement-progress",
            json!({
                "taskId":self.task, "stage":stage, "percent":percent,
            }),
        );
    }
}

static ACTIVE: Mutex<Option<(String, watch::Sender<bool>)>> = Mutex::new(None);
struct Registration;
impl Drop for Registration {
    fn drop(&mut self) {
        ACTIVE.lock().take();
    }
}

#[tauri::command]
pub(crate) fn paid_supplement_cancel(window: tauri::WebviewWindow, task_id: String) -> Result<()> {
    plugin::require_main(&window)?;
    if let Some((_, sender)) = ACTIVE.lock().as_ref().filter(|(id, _)| id == &task_id) {
        sender.send_replace(true);
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn paid_supplement_transfer(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    addr: String,
    task_id: String,
    selection: Selection,
) -> Result<Value> {
    plugin::require_main(&window)?;
    if task_id.is_empty()
        || task_id.len() > 64
        || selection.asset_id.trim().is_empty()
        || selection.variant_id.is_empty()
        || selection.product_id.is_empty()
        || selection.plugin_id.is_empty()
    {
        return Err(INVALID.into());
    }
    let (sender, mut cancel) = watch::channel(false);
    let _registration = {
        let mut active = ACTIVE.lock();
        if active.is_some() {
            return Err("已有素材正在补传".into());
        }
        *active = Some((task_id.clone(), sender));
        Registration
    };
    let observed = crate::integrity::resource_check()?;
    let supervisor = crate::conn::get().ok_or(LOST)?;
    let link = supervisor.plugin_link(&addr)?;
    let started = supervisor.install_link_started_at().ok_or(LOST)?;
    let (base, token, fp, secret, public) = paid::with_ctx(&state, |c| {
        Ok((
            c.base.clone(),
            c.token().map(str::to_owned),
            c.fp.clone(),
            c.secret.clone(),
            c.pub_b64.clone(),
        ))
    })
    .map_err(|_| REVOKED)?;
    let token = token.ok_or(REVOKED)?;
    if crate::vivo::is_vivo(&addr).await {
        return Err("仅支持小米设备".into());
    }
    let info = tokio::select! {
        _ = cancel.wait_for(|stop| *stop) => return Err(CANCELLED.into()),
        result = crate::bridge::device_get_data(addr.clone(), "info".into()) => result.map_err(|_| LOST)?,
    };
    let model = info["model"].as_str().unwrap_or_default();
    let product = info["productDevice"]
        .as_str()
        .or_else(|| info["product_device"].as_str())
        .unwrap_or_default();
    let firmware = info["firmwareVersion"]
        .as_str()
        .or_else(|| info["firmware_version"].as_str())
        .filter(|v| !v.is_empty())
        .ok_or(LOST)?;
    let code = crate::bridge::xiaomi_hardware_device_code(model, product).ok_or(LOST)?;
    let target = crate::bridge::FirmwareTarget {
        device_code: code.into(),
        model: model.into(),
        product_device: product.into(),
        firmware_version: firmware.into(),
    };
    let digest = paid::wearable_id(&info, false).ok_or(LOST)?;
    let request = authorization_request(
        &selection,
        &public,
        json!({"device_code":code,"device_model":target.download_device_model(),
        "device_firmware":firmware,"wearable_digest":digest,"device_fp":fp,"debugger_observed":observed}),
    );
    let mut io = Live {
        window: &window,
        state: &state,
        task: &task_id,
        link,
        started,
        base,
        token,
        request,
        plugin: None,
        cancel: cancel.clone(),
        events: corelib::events::subscribe(),
    };
    Transfer {
        task: &task_id,
        selection: &selection,
        final_sent: false,
    }
    .execute(&mut io, &secret, &addr, cancel)
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes_gcm::{
        Aes256Gcm, KeyInit, Nonce,
        aead::{Aead, Payload},
    };
    use x25519_dalek::PublicKey;

    struct Fake {
        meta: Value,
        ciphertext: Vec<u8>,
        sent: Vec<Value>,
        received: Vec<u8>,
        mode: &'static str,
        auth: usize,
        downloads: usize,
    }
    impl Fake {
        fn new(secret: &StaticSecret) -> Self {
            let source = vec![0x55; CHUNK * 2 + 1];
            let ephemeral = StaticSecret::random_from_rng(rand::rngs::OsRng);
            let shared = ephemeral.diffie_hellman(&PublicKey::from(secret));
            let mut key = [0; 32];
            hkdf::Hkdf::<sha2::Sha256>::new(Some(&[2; 16]), shared.as_bytes())
                .expand(b"wf-cek-wrap-v1", &mut key)
                .unwrap();
            let file_key = [3; 32];
            let wrapped = Aes256Gcm::new_from_slice(&key)
                .unwrap()
                .encrypt(Nonce::from_slice(&[4; 12]), file_key.as_slice())
                .unwrap();
            let ciphertext = Aes256Gcm::new_from_slice(&file_key)
                .unwrap()
                .encrypt(
                    Nonce::from_slice(&[5; 12]),
                    Payload {
                        msg: &source,
                        aad: b"wf-file-v1",
                    },
                )
                .unwrap();
            let meta = json!({"ok":true,"product_id":"product","variant_id":"slot","version_id":1,"asset_id":"asset",
                "file_name":"demo.dat","format":"bin","size_plain":source.len(),"sha256_plain":paid::sha256_hex(&source),
                "protocol_version":PROTOCOL,"target_package":"com.example.watch","plugin_id":"market","plugin_version_id":"release",
                "plugin_version":"1","plugin_sha256_plain":"a".repeat(64),"manifest_id":"org.example","plugin_name":"示例",
                "review_revision":"rev4","delivery_config_digest":"cfg","delivery_permit":"prepare","download_ticket":"download",
                "sha256_cipher":paid::sha256_hex(&ciphertext),"file_nonce":STANDARD.encode([5;12]),
                "key_wrap":{"epk":STANDARD.encode(PublicKey::from(&ephemeral).as_bytes()),"salt":STANDARD.encode([2;16]),
                    "wrap_nonce":STANDARD.encode([4;12]),"cipher":STANDARD.encode(wrapped)}});
            Self {
                meta,
                ciphertext,
                sent: vec![],
                received: vec![],
                mode: "ok",
                auth: 0,
                downloads: 0,
            }
        }
        async fn attempt(&mut self, secret: &StaticSecret, mode: &'static str) -> Result<Value> {
            self.mode = mode;
            self.sent.clear();
            self.received.clear();
            let selection = Selection {
                product_id: "product".into(),
                variant_id: "slot".into(),
                asset_id: "asset".into(),
                sha256_plain: field(&self.meta, "sha256_plain").unwrap().into(),
                plugin_id: "market".into(),
            };
            let (_sender, cancel) = watch::channel(false);
            Transfer {
                task: "test",
                selection: &selection,
                final_sent: false,
            }
            .execute(self, secret, &uuid::Uuid::new_v4().to_string(), cancel)
            .await
        }
    }
    impl Channel for Fake {
        fn check(&self) -> Result<()> {
            match self.mode {
                "cancel" if self.sent.len() == 2 => Err(CANCELLED.into()),
                "switch" if self.sent.len() == 2 => Err(LOST.into()),
                _ => Ok(()),
            }
        }
        async fn authorize(&mut self, permit: Option<&str>) -> Result<Value> {
            self.auth += 1;
            if self.mode == "refund" {
                return Err(REVOKED.into());
            }
            let mut meta = self.meta.clone();
            if let Some(value) = permit {
                assert_eq!(value, "prepare");
                if self.mode == "changed" {
                    meta["review_revision"] = json!("rev5");
                }
            } else {
                for k in ["download_ticket", "key_wrap", "file_nonce", "sha256_cipher"] {
                    meta.as_object_mut().unwrap().remove(k);
                }
            }
            Ok(meta)
        }
        async fn bind(&mut self, meta: &Value) -> Result<()> {
            if self.mode == "disabled" {
                return Err(INVALID.into());
            }
            assert_eq!(meta["plugin_id"], "market");
            Ok(())
        }
        async fn download(&mut self, ticket: &str, size: usize) -> Result<Vec<u8>> {
            self.downloads += 1;
            assert_eq!(ticket, "download");
            assert_eq!(size, self.ciphertext.len());
            let mut bytes = self.ciphertext.clone();
            if self.mode == "corrupt" {
                bytes[0] ^= 1;
            }
            Ok(bytes)
        }
        async fn refresh_receiver(&self) -> Result<()> {
            Ok(())
        }
        async fn send(&mut self, package: &str, bytes: Zeroizing<Vec<u8>>) -> Result<()> {
            assert_eq!(package, "com.example.watch");
            assert!(bytes.len() <= 4096);
            if self.mode == "stall_send" && self.sent.len() == 1 {
                std::future::pending::<()>().await;
            }
            let mut frame: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(frame["protocol"], PROTOCOL);
            assert_eq!(frame["taskId"], "test");
            assert_eq!(frame["sha256Plain"], self.meta["sha256_plain"]);
            assert_eq!(frame["total"], 3);
            if frame["type"] == "chunk" {
                assert_eq!(frame["seq"], self.sent.len() - 1);
                self.received.extend(
                    STANDARD
                        .decode(frame["data"].take().as_str().unwrap())
                        .unwrap(),
                );
            }
            self.sent.push(frame);
            Ok(())
        }
        async fn receive(&mut self, _: &str) -> Result<Value> {
            let mut ack = self.sent.last().unwrap().clone();
            ack["ok"] = json!(true);
            match ack["type"].as_str().unwrap() {
                "status" => {
                    ack["applied"] = json!(self.mode == "already");
                    ack["freeBytes"] = json!(if self.mode == "full" { 1 } else { 10000 });
                    if self.mode == "protocol" {
                        ack["protocol"] = json!("v0");
                    }
                    if self.mode == "wrong" {
                        ack["assetId"] = json!("other");
                    }
                }
                "chunk" if self.mode == "disconnect" => return Err(LOST.into()),
                "chunk" if self.mode == "last" && ack["seq"] == 2 => return Err(LOST.into()),
                "commit" => {
                    if self.mode == "timeout" {
                        return std::future::pending().await;
                    }
                    ack["applied"] = json!(self.mode != "pending");
                }
                _ => (),
            }
            Ok(ack)
        }
        fn progress(&self, _: &str, percent: usize) {
            assert!(percent <= 100);
        }
    }

    #[test]
    fn preparation_and_review_metadata_match_server_contract() {
        let fake = Fake::new(&StaticSecret::random_from_rng(rand::rngs::OsRng));
        let selection = Selection {
            product_id: "product".into(),
            variant_id: "slot".into(),
            asset_id: "asset".into(),
            plugin_id: "market".into(),
            sha256_plain: fake.meta["sha256_plain"].as_str().unwrap().into(),
        };
        let request = authorization_request(&selection, "public", json!({"device_fp":"fp"}));
        assert_eq!(
            request,
            json!({"product_id":"product","variant_id":"slot","asset_id":"asset",
            "device_public_key":"public","device_fp":"fp","prepare_only":true})
        );
        assert!(selection.verify(&fake.meta).is_ok());
        for (key, value) in [
            ("version_id", json!("1")),
            ("review_revision", json!(4)),
            ("protocol_version", json!(1)),
            ("plugin_version", Value::Null),
        ] {
            let mut meta = fake.meta.clone();
            meta[key] = value;
            assert!(selection.verify(&meta).is_err());
        }
    }

    #[tokio::test]
    async fn cancelled_send_drops_the_guarded_frame_and_plaintext() {
        let secret = StaticSecret::random_from_rng(rand::rngs::OsRng);
        let mut io = Fake::new(&secret);
        let before = WIPES.with(|n| n.get());
        assert!(
            tokio::time::timeout(Duration::from_millis(50), io.attempt(&secret, "stall_send"))
                .await
                .is_err()
        );
        assert_eq!(WIPES.with(|n| n.get()), before + 1);
        assert_eq!(io.sent.len(), 1);
    }

    #[tokio::test]
    async fn encrypted_roundtrip_retry_idempotence_and_refund() {
        let secret = StaticSecret::random_from_rng(rand::rngs::OsRng);
        let mut io = Fake::new(&secret);
        io.meta["version_id"] = json!(1);
        assert_eq!(io.attempt(&secret, "disconnect").await.unwrap_err(), LOST);
        assert_eq!(
            io.attempt(&secret, "ok").await.unwrap(),
            json!({"confirmed":true,"unconfirmed":false})
        );
        assert_eq!(io.received, vec![0x55; CHUNK * 2 + 1]);
        assert_eq!(io.sent.len(), 5);
        assert_eq!(
            io.attempt(&secret, "already").await.unwrap()["confirmed"],
            true
        );
        assert_eq!(io.sent.len(), 1);
        assert_eq!(io.attempt(&secret, "refund").await.unwrap_err(), REVOKED);
        assert!(io.sent.is_empty());
        assert_eq!((io.auth, io.downloads), (7, 3));
    }

    #[tokio::test]
    async fn aborts_before_final_chunk_and_never_guesses_after_it() {
        let secret = StaticSecret::random_from_rng(rand::rngs::OsRng);
        let mut io = Fake::new(&secret);
        for mode in ["changed", "disabled", "corrupt"] {
            assert!(io.attempt(&secret, mode).await.is_err());
            assert!(io.sent.is_empty());
        }
        let before = WIPES.with(|n| n.get());
        for mode in ["protocol", "full", "wrong", "switch", "cancel"] {
            assert!(io.attempt(&secret, mode).await.is_err());
            assert!(io.sent.len() <= 2);
        }
        for mode in ["last", "timeout", "pending"] {
            assert_eq!(
                io.attempt(&secret, mode).await.unwrap(),
                json!({"confirmed":false,"unconfirmed":true})
            );
        }
        io.meta["sha256_plain"] = json!("0".repeat(64));
        assert_eq!(io.attempt(&secret, "ok").await.unwrap_err(), CORRUPT);
        assert!(io.sent.is_empty());
        assert_eq!(WIPES.with(|n| n.get()), before + 9);
    }

    #[test]
    fn panic_wipes_plaintext_and_production_has_no_file_sink() {
        let before = WIPES.with(|n| n.get());
        let _ = std::panic::catch_unwind(|| {
            let _plain = Plain(vec![0x55; 40]);
            panic!("stop")
        });
        assert_eq!(WIPES.with(|n| n.get()), before + 1);
        let src = include_str!("paid_supplement.rs")
            .split("mod tests {")
            .next()
            .unwrap();
        for sink in [
            "fs::",
            "File::",
            "log::",
            "/cache",
            "/data",
            "PathBuf",
            "atomic_write",
        ] {
            assert!(!src.contains(sink));
        }
    }
}
