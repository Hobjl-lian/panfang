//! 崩溃现场：把 Rust panic 的位置与消息留下来。
//!
//! 为什么需要：release 包是 `panic = "abort"`，任何一次 panic 都会让整个进程退出；
//! 而 release 又去掉了 unwind 表 —— 系统崩溃弹窗里那串 `#01 pc 000000000135a8b0 /libwf_installer_lib.so`
//! 看起来像调用栈，实际上从第二帧开始全是栈上的旧返回地址，**谁也没法还原**（2026-12-04 买家反馈：
//! 一连接手环就闪退，只有一屏没有符号的地址）。
//!
//! Rust 默认把 panic 文本写进 stderr，安卓上会落到 logcat 的 `rust` tag；但「诊断导出」过去只抓
//! `WFInstaller:*`，所以那句 `panicked at src/...:123: ...` 一直被过滤掉。这里做两件事：
//!
//!  1. 装一个 panic hook：用 `WFInstaller` tag 再写一遍（诊断导出必收），同时追加到
//!     `<app_data>/panic.log`（logcat 被刷掉、用户重启后再导出也还有据可查）；
//!  2. 下次启动时由 [`report_pending`] 把上次现场报到打点接口，买家不用做任何操作。
//!
//! 注意 hook 里只做「打日志 + 写文件」：不碰本进程的任何锁（panic 很可能就发生在持锁期间），
//! 否则会从「闪退」变成「卡死」。

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// panic.log 上限；超过就只留最后一半，防止无限增长。
const MAX_BYTES: usize = 64 * 1024;

/// 应用数据目录。hook 可能比 `setup` 更早触发，所以先装 hook、后面再登记目录。
static DIR: OnceLock<PathBuf> = OnceLock::new();

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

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

            // ① logcat：release 的 android_logger 级别是 Info，error 一定落盘；
            //    诊断导出的 `WFInstaller:*` 过滤器能抓到这一行。
            log::error!("[panic] thread '{thread}' panicked at {location}: {message}");

            // ② 文件：用户重启后再导出诊断包也还能看到（logcat 可能已经被别的日志刷掉）。
            if let Some(dir) = DIR.get() {
                let line = format!("ts={} thread={thread} at={location} msg={message}\n", unix_now());
                let _ = append_capped(&dir.join("panic.log"), &line);
            }
        }));
    });
}

/// 登记应用数据目录（`setup` 里 `diag::init` 之后调）。
pub fn attach(dir: &Path) {
    let _ = DIR.set(dir.to_path_buf());
}

fn append_capped(path: &Path, line: &str) -> std::io::Result<()> {
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() as usize + line.len() > MAX_BYTES {
            let old = std::fs::read(path).unwrap_or_default();
            let start = old.len().saturating_sub(MAX_BYTES / 2);
            let mut kept = String::from_utf8_lossy(&old[start..]).into_owned();
            kept.push_str(line);
            return std::fs::write(path, kept);
        }
    }
    let mut file = std::fs::OpenOptions::new().create(true).append(true).open(path)?;
    file.write_all(line.as_bytes())?;
    file.flush()
}

/// 启动时调：把上次崩溃现场送上报点接口，并塞进「最近事件」（反馈页可复制）。
///
/// 报完就把 panic.log 收走，避免每次启动都重复上报；同一进程里 `diag::recent()`
/// 已经留了一份，诊断导出照常能看到。
pub fn report_pending(dir: &Path) {
    let path = dir.join("panic.log");
    let Ok(text) = std::fs::read_to_string(&path) else {
        return;
    };
    let text = text.trim();
    if text.is_empty() {
        let _ = std::fs::remove_file(&path);
        return;
    }
    // 诊断包 report.json 里单独留一份（比在 logcat 里翻更直观）
    crate::diag::set_context("last_panic", serde_json::json!({ "text": text }));
    crate::diag::report("crash", "panic", text, None);
    let _ = std::fs::rename(&path, dir.join("panic.reported.log"));
}
