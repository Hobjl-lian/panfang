//! livephoto：读实况照片的配对视频（安卓）。
//!
//! vivo（OriginOS）把实况照片存成「JPG + 同名 MP4」两个文件，JPG 本身不带视频。
//! 网页的 `<input type=file>` 只能拿到 JPG，所以由原生侧按文件名去系统媒体库
//! 找同名视频，找到就把字节回传给前端，用户全程只需要选一张照片。

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Runtime,
};
#[cfg(target_os = "android")]
use tauri::Manager;

#[cfg(target_os = "android")]
mod mobile;

/// 找到的配对视频：base64 字节 + 实际文件名。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairedVideo {
    pub b64: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
struct FindArg<'a> {
    name: &'a str,
}

#[derive(Debug, Deserialize)]
struct FindResult {
    video: Option<PairedVideo>,
}

/// 插件句柄（主 crate 通过 `app.live_photo()` 拿到它）。
pub struct LivePhoto<R: Runtime> {
    handle: PluginHandle<R>,
}

#[cfg(target_os = "android")]
impl<R: Runtime> LivePhoto<R> {
    /// 按照片文件名去媒体库找同名视频；没有返回 None。
    ///
    /// 读取视频字节是阻塞操作（3 秒 4K 约几 MB），主 crate 用 spawn_blocking 包。
    pub fn find_paired_video(&self, name: &str) -> Result<Option<PairedVideo>, String> {
        self.handle
            .run_mobile_plugin::<FindResult>("findPairedVideo", FindArg { name })
            .map(|r| r.video)
            .map_err(|e| e.to_string())
    }
}

#[cfg(not(target_os = "android"))]
impl<R: Runtime> LivePhoto<R> {
    pub fn find_paired_video(&self, _name: &str) -> Result<Option<PairedVideo>, String> {
        Ok(None)
    }
}

/// 取插件句柄：`app.live_photo()`（仅安卓）。
#[cfg(target_os = "android")]
pub trait LivePhotoExt<R: Runtime> {
    fn live_photo(&self) -> &LivePhoto<R>;
}

#[cfg(target_os = "android")]
impl<R: Runtime, T: tauri::Manager<R>> LivePhotoExt<R> for T {
    fn live_photo(&self) -> &LivePhoto<R> {
        self.state::<LivePhoto<R>>().inner()
    }
}

/// 初始化插件（安卓注册 Kotlin 插件；其他平台只是编译通过）。
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("livephoto")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let lp = mobile::init(app, api)?;
                app.manage(lp);
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }
            Ok(())
        })
        .build()
}
