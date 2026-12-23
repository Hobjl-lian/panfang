# 构建说明

盘坊客户端使用 Tauri 2、React 和 Vite，主要目标平台为 Android。

## 准备依赖

需要 Git、Python 3、Rust stable（1.90+）、Node.js 20.19+ / 22.12+（推荐 24.x）和 npm。Windows 下使用 Git Bash，并安装 Visual Studio C++ 生成工具。从仓库根目录执行以下命令。

```bash
bash scripts/init-upstream.sh
cargo install tauri-cli --version '^2'
cd app
npm --prefix ui-react ci
```

初始化脚本拉取 [AstroBox-NG](https://github.com/AstralSightStudios/AstroBox-NG) 及其模块的固定版本，放置 netcfg 占位实现，并自动应用蓝牙、Core（五份拆分补丁）、插件系统、经典蓝牙和内置浏览器的补丁。检测到未识别的本地修改时，脚本会保留现场并中止。

## Android arm64

安装 JDK 17、Android SDK Platform 37、Build-Tools 36.0.0、Platform-Tools 和 NDK 27.0.12077973。在 `app` 目录执行以下命令，将示例路径替换为本机路径。

```bash
rustup target add aarch64-linux-android
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/Android/Sdk
export NDK_HOME="$ANDROID_HOME/ndk/27.0.12077973"
cargo tauri android build --apk --target aarch64
```

若 Windows 下链接器不能处理中文路径，可将 `CARGO_TARGET_DIR` 设为纯 ASCII 路径。未签名 APK 位于 `src-tauri/gen/android/app/build/outputs/apk/` 下。先用 `zipalign` 做 16 KB 页对齐，再用自己的密钥通过 `apksigner` 签名，详见[构建说明](./README.md#构建)。

自行签名的版本无法覆盖安装官方版本，依赖官方应用身份核验的部分在线资源功能也会受限。

## 许可

客户端采用 [AGPL-3.0](./LICENSE)。上游署名和第三方许可见 [README](./README.md) 与 [第三方许可清单](./THIRD_PARTY_LICENSES.md)。

项目主页 <https://github.com/Hobjl-lian/panfang>
