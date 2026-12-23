# 盘坊客户端

盘坊支持连接穿戴设备、安装表盘与快应用、预览和编辑表盘。Android 是主要目标平台，桌面端用于调试和预览。

## 开源许可与署名

盘坊由 Hobjl 开发，[项目源码](https://github.com/Hobjl-lian/panfang)以 [AGPL-3.0](../LICENSE) 分发。客户端通过 Cargo 路径依赖复用 **AstralSight Studios** 的 [AstroBox-NG](https://github.com/AstralSightStudios/AstroBox-NG) 及以下独立仓库。

- AstroBox-NG 主仓和以下模块采用 AGPL-3.0，并要求保留作者名、仓库地址等署名信息。[`core`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Core)、[`account`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Account)、[`bluetooth`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Bluetooth)、[`btclassic-spp`](https://github.com/AstralSightStudios/AstroBox-NG-Plugin-BtClassicSpp)、[`app_wasm`](https://github.com/AstralSightStudios/AstroBox-NG-Module-AppWasm)、[`provider`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Provider)、[`pluginsystem`](https://github.com/AstralSightStudios/AstroBox-NG-Module-PluginSystem)、[`frontbridge`](https://github.com/AstralSightStudios/AstroBox-NG-Module-FrontBridge)。其中 `core` 提供 `corelib`。
- [`pb`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Pb) 由 AstralSight Studios 开发，固定版本的 `LICENSE` 为 AGPL-3.0。
- [`vivo_msgpack`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Vivo-MsgPack) 和 [`inappbrowser`](https://github.com/AstralSightStudios/AstroBox-NG-Plugin-InAppBrowser) 的作者为 AstralSight Studios。在本项目固定的两个版本中未发现独立许可声明，授权范围尚待上游确认，此处不对其许可类型作推定。

[上游初始化脚本](../scripts/init-upstream.sh)固定了主仓和各模块版本，应用[本地补丁](../docs/patches/)，并以 [netcfg 占位实现](../vendor/netcfg/)替代上游私有模块。插件接口、脚本运行时、Wry 和字体的版权及许可见[第三方许可](../THIRD_PARTY_LICENSES.md)。

## 工程结构

- `ui-react/` 使用 React 和 Vite，界面入口为 `src/App.tsx`。Tauri 在开发时启动 Vite，打包时构建前端并读取 `ui-react/dist/`。
- `src-tauri/src/` 包含 Rust 入口、设备连接、表盘编辑和安装功能。
- `src-tauri/plugins/` 包含安装器、连接保活、实况照片、景深抠图和插件网页视图（`pluginwebview`）等本地插件。
- `src-tauri/gen/android/` 为 Android 工程。初始化脚本将上游模块放在仓库根目录下的 `repos/AstroBox-NG/`。

## 准备与调试

需要 Git、Python 3、Rust stable（1.90+）、Node.js 20.19+ / 22.12+（推荐 24.x）和 npm。Windows 下使用 Git Bash，并安装 Visual Studio C++ 生成工具。以下命令从仓库根目录开始执行。

```bash
bash scripts/init-upstream.sh
cargo install tauri-cli --version '^2'
cd app
npm --prefix ui-react ci
```

在 `app` 目录执行 `cargo tauri dev` 进行桌面调试。

## Android arm64

安装 JDK 17、Android SDK Platform 37、Build-Tools 36.0.0、Platform-Tools 和 NDK 27.0.12077973。完成上述准备后，在 `app` 目录执行以下命令，将示例路径替换为本机路径。

```bash
rustup target add aarch64-linux-android
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/Android/Sdk
export NDK_HOME="$ANDROID_HOME/ndk/27.0.12077973"
cargo tauri android build --apk --target aarch64
```

若 Windows 下链接器不能处理中文路径，可将 `CARGO_TARGET_DIR` 设为纯 ASCII 路径。未签名 APK 位于 `src-tauri/gen/android/app/build/outputs/apk/` 下。

先用 `zipalign` 做 16 KB 页对齐，再用 `apksigner` 签名。具体步骤见[根目录构建说明](../README.md#构建)。

自行签名的版本无法覆盖安装官方版本，依赖官方应用身份核验的部分在线资源功能也会受限。请离线备份签名密钥，避免将密钥或口令写入仓库。
