use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use log::{Log, Metadata, Record};
use serde_json::{Value, json};

const FILE_LIMIT: u64 = 512 * 1024;
const MEMORY_LIMIT: usize = 512;
static RING: OnceLock<RingLogger> = OnceLock::new();

struct Entry {
    text: String,
    persisted: bool,
}

#[derive(Default)]
struct State {
    recent: VecDeque<Entry>,
    write_error: Option<std::io::ErrorKind>,
}

struct RingLogger {
    dir: Option<PathBuf>,
    state: Mutex<State>,
    sink: Box<dyn Log>,
}

pub(super) fn init(dir: Option<PathBuf>) {
    let level = if cfg!(debug_assertions) {
        log::LevelFilter::Debug
    } else {
        log::LevelFilter::Info
    };
    #[cfg(target_os = "android")]
    let sink = android_logger::AndroidLogger::new(
        android_logger::Config::default()
            .with_max_level(level)
            .with_tag("WFInstaller"),
    );
    #[cfg(not(target_os = "android"))]
    let sink =
        env_logger::Builder::from_env(env_logger::Env::default().default_filter_or(level.as_str()))
            .format_timestamp_millis()
            .build();

    let logger = RING.get_or_init(|| RingLogger {
        dir,
        state: Mutex::new(State::default()),
        sink: Box::new(sink),
    });
    if log::set_logger(logger).is_ok() {
        log::set_max_level(level);
    }
}

impl Log for RingLogger {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        metadata.level() <= log::max_level()
    }

    fn log(&self, record: &Record<'_>) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let raw = record.args().to_string();
        let safe = super::trace::safe_text(&raw, 2048);
        let message = if safe.is_empty() && !raw.is_empty() {
            "[redacted]"
        } else {
            &safe
        };
        self.sink.log(
            &Record::builder()
                .args(format_args!("{message}"))
                .level(record.level())
                .target(record.target())
                .module_path(record.module_path())
                .file(record.file())
                .line(record.line())
                .build(),
        );
        let text = format!(
            "{} {} {} {}\n",
            super::unix_now_ms(),
            record.level(),
            record.target(),
            message,
        );
        self.write_entry(&text);
    }

    fn flush(&self) {
        self.sink.flush();
    }
}

impl RingLogger {
    fn write_entry(&self, text: &str) {
        if let Ok(mut state) = self.state.lock() {
            let result = self.dir.as_ref().map(|dir| {
                fs::create_dir_all(dir)?;
                let current = dir.join("rust-ring.log");
                if fs::metadata(&current)
                    .is_ok_and(|meta| meta.len() + text.len() as u64 > FILE_LIMIT)
                {
                    let previous = dir.join("rust-ring.previous.log");
                    match fs::remove_file(&previous) {
                        Ok(()) => {}
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                        Err(error) => return Err(error),
                    }
                    fs::rename(&current, previous)?;
                }
                OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(current)?
                    .write_all(text.as_bytes())
            });
            state.write_error = result
                .as_ref()
                .and_then(|status| status.as_ref().err())
                .map(|error| error.kind());
            if state.recent.len() == MEMORY_LIMIT {
                state.recent.pop_front();
            }
            state.recent.push_back(Entry {
                text: text.to_owned(),
                persisted: result.is_some_and(|status| status.is_ok()),
            });
        }
    }
}

pub(super) fn snapshot() -> (String, Value) {
    let Some(logger) = RING.get() else {
        return (
            String::new(),
            json!({"status":"missing", "missing_reason":"logger_not_initialized"}),
        );
    };
    let Ok(state) = logger.state.lock() else {
        return (
            String::new(),
            json!({"status":"missing", "missing_reason":"logger_lock_unavailable"}),
        );
    };
    let mut log = String::new();
    let mut files = Vec::new();
    if let Some(dir) = &logger.dir {
        for name in ["rust-ring.previous.log", "rust-ring.log"] {
            match fs::read_to_string(dir.join(name)) {
                Ok(text) if !text.is_empty() => {
                    log.push_str(&text);
                    files.push(json!({"file":name,"status":"ok","bytes":text.len()}));
                }
                Ok(_) => files.push(json!({"file":name,"status":"missing","missing_reason":"empty"})),
                Err(error) => files.push(json!({"file":name,"status":"missing","missing_reason":format!("{:?}",error.kind())})),
            }
        }
    }
    let disk_available = !log.is_empty();
    let mut memory_lines = 0;
    for entry in &state.recent {
        if !disk_available || !entry.persisted {
            log.push_str(&entry.text);
            memory_lines += 1;
        }
    }
    let status = json!({
        "status": if log.is_empty() { "missing" } else { "ok" },
        "missing_reason": log.is_empty().then_some("no_records"),
        "files": files,
        "write_error": state.write_error.map(|error| format!("{error:?}")),
        "memory_entries": state.recent.len(),
        "memory_entries_exported": memory_lines,
    });
    (log, status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logger_keeps_two_bounded_files_and_scrubs_records_before_writing() {
        let dir = std::env::temp_dir().join(format!("wf-ring-{:016x}", rand::random::<u64>()));
        let logger = RingLogger {
            dir: Some(dir.clone()),
            state: Mutex::new(State::default()),
            sink: Box::new(env_logger::Builder::new().build()),
        };
        // Log::log is normally filtered by the global facade. Exercise this
        // private sink directly without installing a competing global logger.
        let detail = "测".repeat(2048);
        for _ in 0..190 {
            logger.write_entry(&format!("{detail}\n"));
        }
        let input = "peer AA:BB:CC:DD:EE:FF token=private-session";
        let safe = super::super::trace::safe_text(input, 2048);
        logger.write_entry(&safe);
        for _ in 0..MEMORY_LIMIT {
            logger.write_entry("tail\n");
        }

        let current = dir.join("rust-ring.log");
        let previous = dir.join("rust-ring.previous.log");
        for path in [&current, &previous] {
            let text = fs::read_to_string(path).unwrap();
            assert!(text.len() as u64 <= FILE_LIMIT);
            assert!(!text.contains("AA:BB:CC:DD:EE:FF"));
            assert!(!text.contains("private-session"));
            fs::remove_file(path).unwrap();
        }
        assert_eq!(logger.state.lock().unwrap().recent.len(), MEMORY_LIMIT);
        fs::remove_dir(dir).unwrap();
    }
}
