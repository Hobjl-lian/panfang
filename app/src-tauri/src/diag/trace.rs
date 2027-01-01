use super::{redact_json, unix_now_ms, DIR};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::future::Future;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

const MAX_TRACES: usize = 8;
const MAX_STEPS: usize = 24;
const MAX_SUCCESSFUL: usize = 2;
const MAX_UI_ERRORS: usize = 3;
const STORE: &str = "diagnostic-traces.json";
static HISTORY: OnceLock<Mutex<VecDeque<Value>>> = OnceLock::new();

tokio::task_local! {
    static CURRENT: Trace;
}

struct Trace {
    id: String,
    started: Instant,
    finished: bool,
    connection: bool,
}

fn history() -> &'static Mutex<VecDeque<Value>> {
    HISTORY.get_or_init(|| {
        let saved = DIR.get().and_then(|dir| {
            let path = dir.join(STORE);
            (std::fs::metadata(&path).ok()?.len() <= 256 * 1024).then_some(())?;
            serde_json::from_slice::<VecDeque<Value>>(&std::fs::read(path).ok()?).ok()
        });
        let mut saved = saved.unwrap_or_default();
        saved.truncate(MAX_TRACES);
        Mutex::new(saved)
    })
}

fn persist(history: &VecDeque<Value>) {
    if let Some(dir) = DIR.get() {
        if let Ok(bytes) = serde_json::to_vec(history) {
            let _ = crate::paid::atomic_write(&dir.join(STORE), &bytes);
        }
    }
}

impl Trace {
    fn new(operation: &'static str, metadata: Value) -> Self {
        let id = format!("{:016x}", rand::random::<u64>());
        let connection = operation == "device_connect";
        if connection {
            let mut target = metadata.clone();
            target["trace_id"] = json!(id);
            target["last_stage"] = json!("begin");
            target["last_error_code"] = Value::Null;
            target["last_error"] = Value::Null;
            super::set_context("connection", redact_json(target));
        }
        if let Ok(mut history) = history().lock() {
            history.push_front(redact_json(json!({
                "id": id, "operation": operation, "started_at_ms": unix_now_ms(),
                "metadata": metadata, "outcome": "in_progress", "steps": [],
            })));
            if operation == "ui_runtime" {
                let mut seen = 0;
                history.retain(|trace| {
                    if trace["operation"] != "ui_runtime" {
                        return true;
                    }
                    seen += 1;
                    seen <= MAX_UI_ERRORS
                });
            }
            if history.len() > MAX_TRACES {
                let evict = history
                    .iter()
                    .rposition(|trace| trace["outcome"] == "ok")
                    .unwrap_or(history.len() - 1);
                history.remove(evict);
            }
        }
        Self {
            id,
            started: Instant::now(),
            finished: false,
            connection,
        }
    }

    fn update(&self, update: impl FnOnce(&mut Value), checkpoint: bool) {
        if let Ok(mut history) = history().lock() {
            if let Some(trace) = history.iter_mut().find(|trace| trace["id"] == self.id) {
                update(trace);
                if checkpoint {
                    persist(&history);
                }
            }
        }
    }

    fn point(&self, phase: &'static str, details: Value, progress: bool) {
        if self.connection {
            let mut context = json!({"last_stage": phase, "elapsed_ms": self.started.elapsed().as_millis() as u64});
            if let Some(transport) = details.get("transport") {
                context["transport"] = transport.clone();
            }
            super::update_connection_attempt(&self.id, context);
        }
        self.update(
            |trace| {
                let Some(steps) = trace["steps"].as_array_mut() else {
                    return;
                };
                let point = redact_json(json!({
                    "phase": phase, "elapsed_ms": self.started.elapsed().as_millis() as u64,
                    "details": details,
                }));
                if progress {
                    if let Some(last) = steps.last_mut().filter(|step| step["phase"] == phase) {
                        *last = point;
                        return;
                    }
                }
                if steps.len() == MAX_STEPS {
                    steps.remove(1); // Keep the first stage and the most recent steps.
                }
                steps.push(point);
            },
            !progress,
        );
    }

    fn finish(&mut self, outcome: &'static str, error: Option<&str>) {
        self.finished = true;
        if self.connection {
            let code = error.map(crate::bridge::connection_error_code);
            super::update_connection_attempt(&self.id, json!({
                "outcome": outcome,
                "elapsed_ms": self.started.elapsed().as_millis() as u64,
                "last_error_code": code,
                "last_error": error.map(|message| safe_text(message, 600)),
            }));
        }
        if let Ok(mut history) = history().lock() {
            let Some(trace) = history.iter_mut().find(|trace| trace["id"] == self.id) else {
                return;
            };
            let outcome = if trace["operation"] == "install_paid"
                && (error == Some(crate::paid::CANCELLED_BY_USER)
                    || (outcome == "ok" && super::install_cancelled(trace)))
            {
                "cancelled"
            } else {
                outcome
            };
            trace["outcome"] = json!(outcome);
            trace["duration_ms"] = json!(self.started.elapsed().as_millis() as u64);
            if let Some(error) = error.filter(|_| outcome != "cancelled") {
                trace["error"] = json!(safe_text(error, 600));
                if self.connection {
                    trace["error_code"] = json!(crate::bridge::connection_error_code(error));
                }
            }
            if matches!(outcome, "ok" | "failed" | "cancelled")
                && trace["operation"]
                    .as_str()
                    .is_some_and(|s| s.starts_with("install_"))
            {
                super::outcomes::submit(trace.clone());
            }
            let mut successes = 0;
            history.retain(|trace| {
                if trace["outcome"] == "ok" {
                    successes += 1;
                    return successes <= MAX_SUCCESSFUL;
                }
                true
            });
            persist(&history);
        }
    }
}

impl Drop for Trace {
    fn drop(&mut self) {
        if !self.finished {
            self.finish("interrupted", None);
        }
    }
}

pub(super) fn snapshot() -> Vec<Value> {
    history()
        .lock()
        .map(|history| history.iter().cloned().collect())
        .unwrap_or_default()
}

pub(crate) async fn run<T>(
    operation: &'static str,
    metadata: Value,
    work: impl Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let trace = Trace::new(operation, metadata);
    let mut work = Box::pin(CURRENT.scope(trace, work));
    let result = work.as_mut().await;
    if let Some(mut trace) = work.as_mut().take_value() {
        match &result {
            Ok(_) => trace.finish("ok", None),
            Err(error) => trace.finish("failed", Some(error)),
        }
    }
    result
}

pub(crate) fn stage(phase: &'static str, details: Value) {
    let _ = CURRENT.try_with(|trace| trace.point(phase, details, false));
}

pub(super) fn recent_failure(step: &str) -> Option<String> {
    if !step.starts_with("install_") {
        return None;
    }
    let records = history().lock().ok()?;
    failure_id(&records, step, unix_now_ms())
}

fn failure_id(records: &VecDeque<Value>, step: &str, now_ms: u64) -> Option<String> {
    if !matches!(
        step,
        "install_paid" | "install_market" | "install_local" | "install_video" | "install_depth"
    ) {
        return None;
    }
    let t = records.iter().find(|t| t["operation"] == step)?;
    let end = t["started_at_ms"]
        .as_u64()?
        .saturating_add(t["duration_ms"].as_u64()?);
    if t["outcome"] != "failed" || now_ms.checked_sub(end)? > 5000 {
        return None;
    }
    t["id"].as_str().map(str::to_owned)
}

pub(crate) fn current_id() -> Option<String> {
    CURRENT.try_with(|trace| trace.id.clone()).ok()
}

pub(crate) fn progress(phase: &'static str, details: Value) {
    let _ = CURRENT.try_with(|trace| trace.point(phase, details, true));
}

pub(crate) fn safe_text(text: &str, limit: usize) -> String {
    let safe_lines = text
        .lines()
        .filter(|line| {
            let lower = line.to_ascii_lowercase();
            ![
                "authkey:",
                "authkey=",
                "\"authkey\"",
                "auth_key",
                "auth key:",
                "auth key=",
                "beaconkey:",
                "beaconkey=",
                "openid=",
                "openid:",
                "open_id=",
                "open_id:",
                "\"openid\"",
                "\"open_id\"",
                "token:",
                "token=",
                "token\"",
                "ssecurity",
                "authorization:",
                "authorization=",
                "bearer ",
                "cookie:",
                "cookie=",
                "password:",
                "password=",
                "passwd=",
                "secret=",
                "private_key=",
                "api_key=",
            ]
            .iter()
            .any(|pattern| lower.contains(pattern))
        })
        .collect::<Vec<_>>()
        .join("\n");
    let without_urls: String = safe_lines
        .split_inclusive(char::is_whitespace)
        .map(|part| {
            if part.contains("://") || part.contains("data:") || part.contains("file:/") {
                "[链接已隐藏] "
            } else {
                part
            }
        })
        .collect();
    super::redact_text(&without_urls)
        .chars()
        .take(limit)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn concurrent_operations_keep_their_own_progress_and_results() {
        let first = run("trace_test_failed", Value::Null, async {
            stage("download_request", json!({"attempt": 1}));
            progress("download_progress", json!({"received_bytes": 2}));
            tokio::task::yield_now().await;
            progress("download_progress", json!({"received_bytes": 9}));
            Err::<(), _>("stream closed https://host/dl?sig=private-signature".to_string())
        });
        let second = run("trace_test_ok", Value::Null, async {
            stage("xiaomi_install_result", json!({"ok": true}));
            Ok(())
        });
        let (failure, success) = tokio::join!(first, second);
        assert!(failure.is_err());
        assert!(success.is_ok());
        let records = snapshot();
        let failed = records
            .iter()
            .find(|record| record["operation"] == "trace_test_failed")
            .unwrap();
        let succeeded = records
            .iter()
            .find(|record| record["operation"] == "trace_test_ok")
            .unwrap();
        assert_ne!(failed["id"], succeeded["id"]);
        assert_eq!(failed["outcome"], "failed");
        assert_eq!(failed["steps"].as_array().unwrap().len(), 2);
        assert_eq!(failed["steps"][1]["details"]["received_bytes"], 9);
        assert!(!failed.to_string().contains("private-signature"));
        assert_eq!(succeeded["steps"][0]["phase"], "xiaomi_install_result");
        assert_eq!(succeeded["outcome"], "ok");
    }

    #[test]
    fn video_and_depth_failures_link_only_to_the_latest_matching_attempt() {
        let mut records = VecDeque::new();
        for step in ["install_video", "install_depth"] {
            records.push_front(json!({
                "operation": step, "started_at_ms": 100, "duration_ms": 20, "id": step, "outcome": "failed"
            }));
        }
        for step in ["install_video", "install_depth"] {
            assert_eq!(failure_id(&records, step, 5120).as_deref(), Some(step));
            assert_eq!(failure_id(&records, step, 5121), None);
            records.push_front(json!({
                "operation": step, "started_at_ms": 130, "duration_ms": 10, "outcome": "ok"
            }));
            assert_eq!(failure_id(&records, step, 141), None);
        }
    }
}

#[tauri::command]
pub(crate) fn diag_ui_error(
    kind: String,
    message: String,
    stack: Option<String>,
    command: Option<String>,
) {
    let kind = match kind.as_str() {
        "react_render" => "react_render",
        "unhandled_rejection" => "unhandled_rejection",
        "window_error" => "window_error",
        "bridge_rejection" => "bridge_rejection",
        _ => return,
    };
    let command = command.filter(|name| {
        name.len() <= 80
            && name
                .bytes()
                .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'_')
    });
    let message = safe_text(&message, 600);
    if history().lock().is_ok_and(|history| {
        history.iter().any(|trace| {
            trace["operation"] == "ui_runtime"
                && trace["metadata"]["kind"] == kind
                && trace["metadata"]["command"] == json!(command)
                && trace["error"] == message
                && unix_now_ms().saturating_sub(trace["started_at_ms"].as_u64().unwrap_or(0))
                    < 30_000
        })
    }) {
        return;
    }
    let mut trace = Trace::new("ui_runtime", json!({ "kind": kind, "command": command }));
    if let Some(stack) = stack {
        trace.point("stack", json!({ "frames": safe_text(&stack, 1300) }), false);
    }
    trace.finish("failed", Some(&message));
}
