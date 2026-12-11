//! 崩溃现场：把 Rust panic 的位置与消息留下来。
//!
//! release 包使用 `panic = "abort"` 且裁掉符号。panic hook 在 abort 前留下源码位置，
//! 方便从诊断包定位系统崩溃记录中的地址。直接 SIGABRT 等未进入 hook 的崩溃靠系统日志。
//!
//! Rust 默认把 panic 文本写进 stderr，安卓上会落到 logcat 的 `rust` tag；但「诊断导出」过去只抓
//! `WFInstaller:*`，所以那句 `panicked at src/...:123: ...` 一直被过滤掉。这里做两件事：
//!
//!  1. 装一个 panic hook：用 `WFInstaller` tag 再写一遍，同时写入
//!     `<app_data>/panic.log`（logcat 被刷掉、用户重启后再导出也还有据可查）；
//!  2. 下次启动时由 [`report_pending`] 把上次现场报到打点接口，买家不用做任何操作。
//!
//! 注意 hook 里只做「打日志 + 写文件」：不碰本进程的任何锁（panic 很可能就发生在持锁期间），
//! 否则会从「闪退」变成「卡死」。

use sha2::{Digest, Sha256};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// panic.log 只留最近一次 panic，并限制单条记录的长度。
const MAX_BYTES: usize = 64 * 1024;

/// 应用数据目录。hook 可能比 `setup` 更早触发，所以先装 hook、后面再登记目录。
static DIR: OnceLock<PathBuf> = OnceLock::new();
static WRITING_PANIC: AtomicBool = AtomicBool::new(false);
const PANIC_LOG: &str = "panic.log";
const REPORTED_MARKER: &str = "panic.reported.sha256";

/// 装 hook。整个进程只装一次；重复调用是空操作。
pub fn install() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            let thread = std::thread::current()
                .name()
                .map(str::to_owned)
                .unwrap_or_else(|| "<unnamed>".to_string());
            let location = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                .unwrap_or_else(|| "<unknown>".to_string());
            let payload = info.payload();
            let message = if let Some(s) = payload.downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = payload.downcast_ref::<String>() {
                s.clone()
            } else {
                "<non-string panic payload>".to_string()
            };

            if let Some(dir) = DIR.get() {
                // 并发 panic 时只让一个线程写临时文件。panic=abort 下不等待另一个线程。
                if let Some(_writer) = PanicWriter::claim() {
                    let ts = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default();
                    let line = format!(
                        "ts={}.{:09} pid={} thread={thread} at={location} msg={message}\n",
                        ts.as_secs(),
                        ts.subsec_nanos(),
                        std::process::id(),
                    );
                    if let Err(err) = write_panic(dir, &line) {
                        log::error!("[panic] could not persist crash: {err}");
                    }
                }
            }
            log::error!("[panic] thread '{thread}' panicked at {location}: {message}");
        }));
    });
}

// 在支持 unwind 的构建中，后续 panic 仍然可以写入。
struct PanicWriter;

impl PanicWriter {
    fn claim() -> Option<Self> {
        WRITING_PANIC
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .ok()
            .map(|_| Self)
    }
}

impl Drop for PanicWriter {
    fn drop(&mut self) {
        WRITING_PANIC.store(false, Ordering::Release);
    }
}

/// 在启动 corelib 前创建并登记应用数据目录。
pub fn attach(dir: &Path) {
    if let Err(err) = std::fs::create_dir_all(dir) {
        log::error!("[panic] could not create app data directory: {err}");
    }
    let _ = DIR.set(dir.to_path_buf());
}

fn write_panic(dir: &Path, line: &str) -> io::Result<()> {
    let end = line.floor_char_boundary(MAX_BYTES);
    write_synced(dir, PANIC_LOG, &line.as_bytes()[..end])
}

fn write_synced(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    let temp = dir.join(format!("{name}.tmp"));
    let mut file = std::fs::File::create(&temp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(temp, dir.join(name))?;
    #[cfg(target_os = "android")]
    std::fs::File::open(dir)?.sync_all()?;
    Ok(())
}

fn read_panic(dir: &Path, name: &str) -> Option<String> {
    std::fs::read_to_string(dir.join(name))
        .ok()
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
}

pub(crate) fn last_panic(dir: &Path) -> Option<String> {
    // 旧版会把启动时上报过的日志改名。升级后仍允许从该文件导出。
    read_panic(dir, PANIC_LOG).or_else(|| read_panic(dir, "panic.reported.log"))
}

fn pending_panic(dir: &Path) -> Option<(String, String)> {
    let text = read_panic(dir, PANIC_LOG)?;
    let digest = format!("{:x}", Sha256::digest(text.as_bytes()));
    let reported = std::fs::read_to_string(dir.join(REPORTED_MARKER)).ok();
    (reported.as_deref() != Some(digest.as_str())).then_some((text, digest))
}

/// 启动时尝试上报。服务端接受后单独写入标记，后续导出仍然可以读取现场。
pub fn report_pending(dir: &Path) {
    report_pending_with(dir, crate::diag::report_panic);
}

fn report_pending_with(dir: &Path, report: impl FnOnce(&str, Box<dyn FnOnce() + Send>)) {
    let Some((text, digest)) = pending_panic(dir) else {
        return;
    };
    let dir = dir.to_path_buf();
    report(
        &text,
        Box::new(move || {
            if let Err(err) = write_synced(&dir, REPORTED_MARKER, digest.as_bytes()) {
                log::warn!("[panic] could not mark crash as reported: {err}");
            }
        }),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reported_panic_stays_available_for_export_and_is_not_queued_again() {
        let dir =
            std::env::temp_dir().join(format!("panfang-panic-{:016x}", rand::random::<u64>()));
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("panic.reported.log"), "legacy panic\n").unwrap();
        assert_eq!(last_panic(&dir).as_deref(), Some("legacy panic"));
        assert!(pending_panic(&dir).is_none());

        write_panic(&dir, "ts=1 new panic\n").unwrap();
        // 未收到服务端成功响应时，下一次启动仍能尝试上报。
        report_pending_with(&dir, |text, _delivered| assert_eq!(text, "ts=1 new panic"));
        assert!(pending_panic(&dir).is_some());
        report_pending_with(&dir, |text, delivered| {
            assert_eq!(text, "ts=1 new panic");
            delivered();
        });
        report_pending_with(&dir, |_, _| panic!("reported panic was queued again"));
        assert_eq!(last_panic(&dir).as_deref(), Some("ts=1 new panic"));

        write_panic(&dir, &format!("ts=2 {}", "越界".repeat(MAX_BYTES))).unwrap();
        assert!(pending_panic(&dir).is_some());
        assert!(last_panic(&dir).unwrap().len() <= MAX_BYTES);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
