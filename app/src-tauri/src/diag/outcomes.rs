//! 安装结果与诊断包分开。只传计数与阶段，不传设备地址、安装列表、本地文件名或错误原文。
use super::*;
static Q: OnceLock<Mutex<Vec<Value>>> = OnceLock::new();
fn queue() -> &'static Mutex<Vec<Value>> {
    Q.get_or_init(|| {
        Mutex::new(
            DIR.get()
                .and_then(|dir| std::fs::read(dir.join("install_outcomes.json")).ok())
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default(),
        )
    })
}
fn save(q: &[Value]) {
    if let Some(dir) = DIR.get() {
        let temp = dir.join("install_outcomes.tmp");
        if std::fs::write(&temp, json!(q).to_string()).is_ok() {
            let _ = std::fs::rename(temp, dir.join("install_outcomes.json"));
        }
    }
}
fn payload(t: &Value, c: &Value) -> Option<Value> {
    if c["trace_id"] != t["id"] || !t["operation"].as_str()?.starts_with("install_") {
        return None;
    }
    let (source, id) = match c["source"].as_str()? {
        "paid" => ("paid", c["file_id"].as_str().unwrap_or("").to_string()),
        "market" => (
            "market",
            c["variant_id"]
                .as_str()
                .map(|s| format!("mkt:{s}"))
                .unwrap_or_default(),
        ),
        "local" => ("local", String::new()),
        _ => return None,
    };
    let mut metrics = json!({"duration_ms":t["duration_ms"],"quickapp":u8::from(c["kind"]=="quickapp" || c["restype"]=="quickapp")});
    for name in [
        "bytes",
        "free_before_bytes",
        "free_after_bytes",
        "quickapp_count_before",
        "quickapp_count_after",
        "quickapp_present_after",
        "quickapp_present_before",
    ] {
        let n = if c[name].is_null() {
            &c[format!("{name}_failure")]
        } else {
            &c[name]
        };
        if let Some(n) = n.as_u64().or_else(|| n.as_bool().map(u64::from)) {
            metrics[name] = json!(n);
        }
    }
    Some(json!({"trace_id":t["id"],"source":source,"resource":id,
        "package_hash":if source=="local"{""}else{c["package_hash"].as_str().unwrap_or("")},
        "model":c["model"].as_str().unwrap_or(""),"firmware":c["firmware"].as_str().unwrap_or(""),
        "app_version":env!("CARGO_PKG_VERSION"),"outcome":t["outcome"],"metrics":metrics,
        "stage":t["steps"].as_array()?.last().and_then(|s|s["phase"].as_str()).unwrap_or("start"),
        "started_at":t["started_at_ms"].as_u64()?/1000}))
}
pub(super) fn submit(t: Value) {
    if DIR.get().is_none() {
        return;
    }
    let Some(c) = context_buf()
        .lock()
        .ok()
        .and_then(|m| m.get("install").cloned())
        .filter(|c| c["trace_id"] == t["id"])
    else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        if c["kind"] == "quickapp" || t["outcome"] == "failed" {
            tokio::time::sleep(Duration::from_secs(4)).await;
        }
        let latest = context_buf()
            .lock()
            .ok()
            .and_then(|m| m.get("install").cloned())
            .filter(|v| v["trace_id"] == t["id"])
            .unwrap_or(c);
        if let Some(v) = payload(&t, &latest) {
            if let Ok(mut q) = queue().lock() {
                q.insert(0, v);
                q.truncate(32);
                save(&q);
            }
            flush().await;
        }
    });
}
pub(super) async fn flush() {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = LOCK.lock().await;
    loop {
        let Some(v) = queue().lock().ok().and_then(|q| q.last().cloned()) else {
            return;
        };
        let Ok(req) = ticket_request(
            reqwest::Method::POST,
            "/v1/diag/attempts",
            Duration::from_secs(8),
            None,
        ) else {
            return;
        };
        match req.json(&v).send().await {
            Ok(resp)
                if resp.status().is_success()
                    || matches!(resp.status().as_u16(), 400 | 413 | 422) => {}
            _ => return,
        }
        if let Ok(mut q) = queue().lock() {
            q.retain(|a| a["trace_id"] != v["trace_id"]);
            save(&q);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private_package_and_unrelated_attempt_never_leave_device() {
        let t = json!({"operation":"install_local","id":"foo","started_at_ms":1234,"duration_ms":500,"steps":[],"outcome":"ok"});
        let mut c = json!({"trace_id":"foo","source":"local","package_hash":"private","file_name":"private","error":"private","quickapp_present_after":true});
        let v = payload(&t, &c).unwrap();
        assert!(!v.to_string().contains("private"));
        assert_eq!(v["metrics"]["quickapp_present_after"], 1);
        c["trace_id"] = json!("new");
        assert!(payload(&t, &c).is_none());
    }
}
