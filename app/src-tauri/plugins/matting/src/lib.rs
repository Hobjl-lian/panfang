//! matting：景深表盘端侧抠图（安卓 ONNX Runtime）。
//!
//! 模型（BiRefNet lite 动态分辨率 fp16）下载到 App 私有目录后完全离线推理：
//! 前端把照片写成临时文件，Kotlin 侧缩放、归一化、跑 ONNX，再把透明前景 PNG 回传。
//! Rust 侧只负责转发命令与缓存 session，不跨 IPC 传模型张量。

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};
#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;
#[cfg(not(target_os = "android"))]
use std::marker::PhantomData;

#[cfg(target_os = "android")]
mod mobile;

/// 设备物理内存（MB）：主 crate 用它决定抠图分辨率（≥7GB 用 768，否则 512）。
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceRam {
    pub ram_mb: u64,
}

/// 一次抠图的统计（尺寸是实际解码/输出尺寸，不是请求的 res）。
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentResult {
    pub elapsed_ms: u64,
    pub width: u32,
    pub height: u32,
    pub res: u32,
}

#[cfg(target_os = "android")]
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SegmentArg<'a> {
    model_path: &'a str,
    input_path: &'a str,
    output_path: &'a str,
    res: u32,
}

/// 插件句柄（主 crate 通过 `app.matting()` 拿到它）。
pub struct Matting<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: PluginHandle<R>,
    // 用函数指针 PhantomData：不把 R 的 Send/Sync 约束带进插件状态
    #[cfg(not(target_os = "android"))]
    _marker: PhantomData<fn() -> R>,
}

#[cfg(target_os = "android")]
impl<R: Runtime> Matting<R> {
    pub fn model_apk(&self) -> Option<std::path::PathBuf> {
        #[derive(Deserialize)]
        struct Apk {
            path: std::path::PathBuf,
        }
        self.handle
            .run_mobile_plugin::<Apk>("modelApk", serde_json::json!({}))
            .ok()
            .map(|apk| apk.path)
    }

    pub fn device_ram_mb(&self) -> Result<u64, String> {
        self.handle
            .run_mobile_plugin::<DeviceRam>("deviceRamMb", serde_json::json!({}))
            .map(|r| r.ram_mb)
            .map_err(|e| e.to_string())
    }

    /// 阻塞调用：解码 + 推理 + PNG 编码都在 Kotlin 单线程池里，主 crate 用 spawn_blocking 包。
    pub fn segment(
        &self,
        model_path: &str,
        input_path: &str,
        output_path: &str,
        res: u32,
    ) -> Result<SegmentResult, String> {
        self.handle
            .run_mobile_plugin::<SegmentResult>(
                "segment",
                SegmentArg {
                    model_path,
                    input_path,
                    output_path,
                    res,
                },
            )
            .map_err(|e| e.to_string())
    }

    /// 释放缓存 session（换模型、内存吃紧或退出景深编辑器时调用）。
    pub fn release(&self) -> Result<(), String> {
        self.handle
            .run_mobile_plugin::<serde_json::Value>("release", serde_json::json!({}))
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

#[cfg(not(target_os = "android"))]
impl<R: Runtime> Matting<R> {
    fn desktop() -> Self {
        Self {
            _marker: PhantomData,
        }
    }

    /// 桌面端没有 ActivityManager：给一个足够大的值，让界面仍按 768 走预览。
    pub fn device_ram_mb(&self) -> Result<u64, String> {
        Ok(16384)
    }

    pub fn segment(
        &self,
        _model_path: &str,
        _input_path: &str,
        _output_path: &str,
        _res: u32,
    ) -> Result<SegmentResult, String> {
        Err("景深抠图仅支持安卓端".to_string())
    }

    pub fn release(&self) -> Result<(), String> {
        Ok(())
    }
}

/// 取插件句柄：`app.matting()`（全平台可用，桌面端方法返回兜底值/错误）。
pub trait MattingExt<R: Runtime> {
    fn matting(&self) -> &Matting<R>;
}

impl<R: Runtime, T: tauri::Manager<R>> MattingExt<R> for T {
    fn matting(&self) -> &Matting<R> {
        self.state::<Matting<R>>().inner()
    }
}

/// 初始化插件（安卓注册 Kotlin 插件；其他平台注册一个只用于编译/兜底的句柄）。
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("matting")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let plugin = mobile::init(app, api)?;
                app.manage(plugin);
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = api;
                app.manage(Matting::<R>::desktop());
            }
            Ok(())
        })
        .build()
}
