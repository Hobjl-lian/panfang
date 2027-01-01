//! 一次性事件投递。断网时只保留脱敏数据，补发不携带可能已经切换的账号。
use super::*;
static QUEUE: OnceLock<Mutex<Vec<Value>>> = OnceLock::new();

// 旧版可能用蓝牙昵称填充 device_model。仅发送新版从型号字段单独保存的值。
fn pending_event(mut event: Value) -> Value {
    if let Some(fields) = event.as_object_mut() {
        if let Some(model) = fields.remove("device_model") {
            fields.insert("hardware_model".into(), model);
        }
    }
    event
}

fn retry_event(mut event: Value) -> Value {
    if let Some(fields) = event.as_object_mut() {
        let model = fields.remove("hardware_model").unwrap_or(Value::Null);
        fields.insert("device_model".into(), model);
        for key in ["message", "device_model", "phone_model", "phone_os"] {
            if let Some(Value::String(text)) = fields.get_mut(key) {
                *text = redact_text(text);
            }
        }
    }
    event
}

fn update(f: impl FnOnce(&mut Vec<Value>)) {
    let Some(dir) = DIR.get() else { return };
    let path = dir.join("diag_pending.json");
    let Ok(mut items) = QUEUE
        .get_or_init(|| {
            Mutex::new(
                std::fs::read(&path)
                    .ok()
                    .and_then(|v| serde_json::from_slice(&v).ok())
                    .unwrap_or_default(),
            )
        })
        .lock()
    else {
        return;
    };
    let n = items.len();
    items.retain(|v| {
        v["occurred_at"]
            .as_i64()
            .is_some_and(|t| t > unix_now() - 86400)
    });
    let removed = n != items.len();
    f(&mut items);
    if !removed && n == items.len() {
        return;
    }
    if items.len() > 64 {
        let extra = items.len() - 64;
        items.drain(..extra);
    }
    let tmp = dir.join("diag_pending.tmp");
    if std::fs::write(&tmp, json!(*items).to_string()).is_ok() {
        let _ = std::fs::rename(tmp, path);
    }
}

async fn post(events: &[Value], auth: bool) -> bool {
    let Some((base, token)) = transport() else {
        return false;
    };
    let Ok(client) = crate::paid::http() else {
        return false;
    };
    let mut req = client
        .post(format!("{}/v1/events", base.trim_end_matches('/')))
        .timeout(Duration::from_secs(8))
        .json(&json!({"events":events}));
    if let Some(token) = token.filter(|_| auth) {
        req = req.bearer_auth(token);
    }
    let Ok(resp) = req.send().await else {
        return false;
    };
    resp.status().is_success()
        && resp
            .json::<Value>()
            .await
            .is_ok_and(|v| v["stored"].as_u64() == Some(events.len() as u64))
}

pub(super) async fn send(event: Value, delivered: Option<Box<dyn FnOnce() + Send>>) {
    if post(std::slice::from_ref(&event), true).await {
        if let Some(cb) = delivered {
            cb()
        }
    } else if delivered.is_none() {
        // 崩溃日志已有独立的确认与重试机制。
        // 与首发共用已清洗的自由文本，保留事件、追踪及故障码原值。
        log::debug!("[diag] event delivery deferred");
        update(|q| q.push(pending_event(event)));
    }
}

pub(super) async fn flush() {
    let mut batch = vec![];
    update(|q| batch.extend(q.iter().take(32).cloned().map(retry_event)));
    if !batch.is_empty() && post(&batch, false).await {
        update(|q| q.retain(|v| !batch.iter().any(|b| b["event_id"] == v["event_id"])));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_removes_legacy_nickname_and_keeps_identifiers_and_codes() {
        let old = json!({
            "device_model":"测试昵称", "message":"demo@example.invalid 13800138000 code=5",
            "phone_model":"demo@example.invalid", "step":"connect",
            "code":"authkey_refresh_reconnect_stopped",
            "trace_id":"sample-trace", "event_id":"sample-event", "device_fp":"sample-device",
        });
        let safe = retry_event(old.clone());
        assert!(safe["device_model"].is_null());
        assert_eq!(safe["message"], "[已隐藏] 138****8000 code=5");
        assert_eq!(safe["phone_model"], "[已隐藏]");
        for field in ["step", "code", "trace_id", "event_id", "device_fp"] {
            assert_eq!(safe[field], old[field]);
        }
        let mut current = safe;
        current["device_model"] = json!("miwear.watch.q66nfccn");
        assert_eq!(retry_event(pending_event(current.clone())), current);
    }
}
