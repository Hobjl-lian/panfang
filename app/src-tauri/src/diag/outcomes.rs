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
        "video" => ("video", String::new()),
        "depth" | "depth_project" => ("depth", String::new()),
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
        "package_hash":if matches!(source, "paid" | "market"){c["package_hash"].as_str().unwrap_or("")}else{""},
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
// 旧服务端会拒收新来源和取消结果。确定无效的记录直接出队，限流或断网留到下次。
fn should_dequeue(status: reqwest::StatusCode) -> bool {
    status.is_success() || matches!(status.as_u16(), 400 | 413 | 422)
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
            Ok(resp) if should_dequeue(resp.status()) => {}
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

    #[tokio::test]
    async fn vivo_dial_preserves_identity_and_records_redacted_failure_before_translation() {
        let mut id = String::new();
        let result = trace::run("install_market", Value::Null, async {
            id = trace::current_id().unwrap();
            set_context("install", json!({
                "source":"market", "variant_id":"example", "resource":"mkt:example",
                "package_hash":"fixture-hash", "bytes":100,
            }));
            update_context("install", json!({"target":"dial", "phase":"push"}));
            update_install_stage(Some(&id), "wait");
            update_install_stage(Some("other"), "done");
            assert_eq!(context_buf().lock().unwrap()["install"]["phase"], "wait");
            crate::bridge::record_vivo_dial_result("wait", (80, 100),
                Some("vivo_install:ack_timeout stage=end demo@example.invalid"));
            Err::<(), _>("安装失败：传输中断".to_string())
        }).await;
        assert!(result.is_err());
        let c = context_buf().lock().unwrap()["install"].clone();
        assert_eq!(c["trace_id"], id);
        assert_eq!(c["resource"], "mkt:example");
        assert_eq!(c["source"], "market");
        assert_eq!(c["phase"], "failed");
        assert_eq!(c["error_code"], "ack_timeout");
        assert_eq!(c["last_stage"], "wait");
        assert_eq!(c["sent_bytes"], 80);
        assert_eq!(c["total_bytes"], 100);
        assert_eq!(c["error"], "vivo_install:ack_timeout stage=end [已隐藏]");
        let t = trace::snapshot().into_iter().find(|t| t["id"] == id).unwrap();
        assert_eq!(t["steps"][0]["details"]["error"], c["error"]);
        let v = payload(&t, &c).unwrap();
        assert_eq!(v["outcome"], "failed");
        assert_eq!(v["source"], "market");
        assert_eq!(v["resource"], "mkt:example");
        assert_eq!(v["package_hash"], "fixture-hash");
        assert!(!v.to_string().contains("ack_timeout"));
    }

    #[tokio::test]
    async fn paid_cancellation_is_reported_separately_from_failure() {
        for (result, stopped, expected) in [
            (Err(crate::paid::CANCELLED_BY_USER.to_owned()), false, "cancelled"),
            (Ok(()), true, "cancelled"),
            (Err("下载失败，连接被取消".to_owned()), false, "failed"),
        ] {
            let mut id = String::new();
            let returned = trace::run("install_paid", Value::Null, async {
                id = trace::current_id().unwrap();
                if stopped {
                    trace::stage("install_cancelled", json!({"error_code":"CANCELLED_BY_USER"}));
                }
                result.clone()
            }).await;
            assert_eq!(returned, result);
            let t = trace::snapshot().into_iter().find(|t| t["id"] == id).unwrap();
            assert_eq!(t["outcome"], expected);
            assert_eq!(t["error"].is_string(), expected == "failed");
            let v = payload(&t, &json!({"trace_id":id,"source":"paid"})).unwrap();
            assert_eq!(v["outcome"], expected);
        }
    }

    #[test]
    fn personal_creations_have_anonymous_install_outcomes() {
        for (source, expected) in [("video", "video"), ("depth", "depth"), ("depth_project", "depth")] {
            let t = json!({"operation":format!("install_{expected}"),"id":"test","started_at_ms":1234,
                "duration_ms":500,"steps":[],"outcome":"failed"});
            let early = payload(&t, &json!({"trace_id":"test","source":source})).unwrap();
            assert_eq!(early["source"], expected);
            assert_eq!(early["outcome"], "failed");
            let c = json!({"trace_id":"test","source":source,"project_id":"private","name":"private",
                "package_hash":"private","resource":"private","bytes":42});
            let v = payload(&t, &c).unwrap();
            assert_eq!(v["source"], expected);
            assert_eq!(v["resource"], "");
            assert_eq!(v["package_hash"], "");
            assert_eq!(v["metrics"]["bytes"], 42);
            assert!(!v.to_string().contains("private"));
        }
    }

    #[test]
    fn incompatible_results_are_discarded_but_transient_errors_are_retried() {
        for status in [204, 400, 413, 422] {
            assert!(should_dequeue(reqwest::StatusCode::from_u16(status).unwrap()));
        }
        for status in [429, 503] {
            assert!(!should_dequeue(reqwest::StatusCode::from_u16(status).unwrap()));
        }
    }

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
