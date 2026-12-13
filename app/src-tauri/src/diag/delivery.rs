//! 一次性事件投递。断网时只保留脱敏数据，补发不携带可能已经切换的账号。
use super::*;
static QUEUE: OnceLock<Mutex<Vec<Value>>> = OnceLock::new();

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
        let mut safe = redact_json(event.clone());
        for field in ["device_fp", "trace_id", "event_id"] {
            safe[field] = event[field].clone();
        }
        update(|q| q.push(safe));
    }
}

pub(super) async fn flush() {
    let mut batch = vec![];
    update(|q| batch.extend(q.iter().take(32).cloned()));
    if !batch.is_empty() && post(&batch, false).await {
        update(|q| q.retain(|v| !batch.iter().any(|b| b["event_id"] == v["event_id"])));
    }
}
