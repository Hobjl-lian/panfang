# 盘坊（Panfang）

面向小米 Vela 穿戴设备的第三方表盘安装工具。目标设备：小米手环 9 / 9 Pro / 10 / 10 Pro / 11、REDMI 手表 5 / 6 等。

功能：

- 小米账号登录 → 自动读取账号下的设备列表（含 authkey），一键连接手环
- 安装表盘 / 快应用（`.bin` 等）到设备，安装时自动留档
- **表盘编辑**：换样式、改可编辑容器（时间/日期/功能位组件）、上传本地照片当壁纸（可多张成一本相册、逐张裁剪、实时预览）
- 本地 `.bin` 解包预览：样式列表、预览图、素材图、图层模型推导
- 全部功能仅安卓端为目标平台；桌面端可跑（用于调试与预览）

> 非官方工具，与小米公司无关联。所有操作在你的设备与账号下进行，风险自担。

---

## 开源许可与署名（重要）

盘坊由 Hobjl 开发，[项目源码](https://github.com/Hobjl-lian/panfang)以 [AGPL-3.0](./LICENSE) 分发。客户端通过 Cargo 路径依赖复用 **AstralSight Studios** 的 [AstroBox-NG](https://github.com/AstralSightStudios/AstroBox-NG) 及以下独立仓库。

- AstroBox-NG 主仓和以下模块采用 AGPL-3.0，并要求保留作者名、仓库地址等署名信息。[`core`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Core)、[`account`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Account)、[`bluetooth`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Bluetooth)、[`btclassic-spp`](https://github.com/AstralSightStudios/AstroBox-NG-Plugin-BtClassicSpp)、[`app_wasm`](https://github.com/AstralSightStudios/AstroBox-NG-Module-AppWasm)、[`provider`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Provider)、[`pluginsystem`](https://github.com/AstralSightStudios/AstroBox-NG-Module-PluginSystem)、[`frontbridge`](https://github.com/AstralSightStudios/AstroBox-NG-Module-FrontBridge)。其中 `core` 提供 `corelib`。
- [`pb`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Pb) 由 AstralSight Studios 开发，固定版本的 `LICENSE` 为 AGPL-3.0。
- [`vivo_msgpack`](https://github.com/AstralSightStudios/AstroBox-NG-Module-Vivo-MsgPack) 和 [`inappbrowser`](https://github.com/AstralSightStudios/AstroBox-NG-Plugin-InAppBrowser) 的作者为 AstralSight Studios。在本项目固定的两个版本中未发现独立许可声明，授权范围尚待上游确认，此处不对其许可类型作推定。

[上游初始化脚本](./scripts/init-upstream.sh)固定了主仓和各模块版本，应用[本地补丁](./docs/patches/)，并以 [netcfg 占位实现](./vendor/netcfg/)替代上游私有模块。插件接口、脚本运行时、Wry 和字体的版权及许可见[第三方许可](./THIRD_PARTY_LICENSES.md)。

获取对应源码时，请同时保留本仓库中的初始化脚本、补丁、锁文件及其指定的上游版本。独立的在线授权服务不随客户端源码提供。

客户端程序源码按 AGPL-3.0 开源；官方安装包内置的原创照片表盘试用样式素材属于作者独立版权美术资产，不包含在开源授权范围内，未随本公开仓库分发。第三方自行编译时可按需替换自有演示素材。

---

## 目录结构

```
app/                         应用（Tauri 2 + React；安卓为目标平台）
  ui-react/src/App.tsx       React 界面入口（Vite 输出到 ui-react/dist）
  src-tauri/src/             Rust 侧：设备桥接、.bin 编解码、编辑模型、下载解密、自更新
  src-tauri/plugins/         自有 Tauri 插件：apkinstaller（调系统安装器）、connkeep（连接保活前台服务）、livephoto（实况照片配对）、matting（景深抠图）、pluginwebview（插件网页视图）
  src-tauri/gen/android/     安卓工程（含 MainActivity 定制）
THIRD_PARTY_LICENSES.md      第三方组件版权与许可
vendor/netcfg/               上游私有模块的等价占位实现（必须，account 依赖）
scripts/init-upstream.sh     拉取上游开源核心并放置占位模块
```

---

## 构建

### 准备依赖

需要 Git、Python 3、Rust stable（1.90+）、Node.js 20.19+ / 22.12+（推荐 24.x）和 npm。Windows 下使用 Git Bash，并安装 Visual Studio C++ 生成工具。以下命令从仓库根目录开始执行。

```bash
bash scripts/init-upstream.sh
cargo install tauri-cli --version '^2'
cd app
npm --prefix ui-react ci
```

初始化脚本会拉取固定版本，并自动应用补丁（含 Core 的五份拆分补丁）。上游工作目录中如有未识别的修改，脚本会中止并保留现场。

### 桌面调试

在 `app` 目录执行 `cargo tauri dev`。Tauri 会启动 Vite 开发服务器。

### Android arm64

安装 JDK 17、Android SDK Platform 37、Build-Tools 36.0.0、Platform-Tools 和 NDK 27.0.12077973。完成上述准备后，在 `app` 目录执行以下命令，将示例路径替换为本机路径。

```bash
rustup target add aarch64-linux-android
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/Android/Sdk
export NDK_HOME="$ANDROID_HOME/ndk/27.0.12077973"
cargo tauri android build --apk --target aarch64
```

若 Windows 下链接器不能处理中文路径，可将 `CARGO_TARGET_DIR` 设为纯 ASCII 路径。未签名 APK 位于 `src-tauri/gen/android/app/build/outputs/apk/` 下。

先用 Android Build-Tools 做 16 KB 页对齐，再用自己的密钥签名。在未签名 APK 所在目录执行以下命令，按提示输入口令。

```bash
zipalign -P 16 -f 4 app-universal-release-unsigned.apk aligned.apk
apksigner sign --ks /path/to/signing.keystore --out panfang-release.apk aligned.apk
```

自行签名的版本无法覆盖安装官方版本，依赖官方应用身份核验的部分在线资源功能也会受限。请离线备份签名密钥，避免将密钥或口令写入仓库。

## 安全与隐私

- 使用小米账号登录时，应用向小米服务请求登录凭证。服务令牌和设备连接密钥保存在应用私有目录，用于后续登录和连接。
- **自动诊断**。连接、安装等操作出现故障时，应用会向盘坊服务发送必要的诊断信息，包括时间、操作步骤、错误码和脱敏后的错误摘要、应用与系统版本、手机和穿戴设备型号，以及随机生成的安装标识。系统 WebView 版本过低时还会报告兼容性信息。
- **主动反馈**。提交智能排查时，应用会附上脱敏后的近期事件、操作过程、相关运行状态、有限长度的日志片段和可用的崩溃信息。快应用运行反馈仅附上相应反馈、设备型号和应用版本。请勿在自行填写的描述中包含口令、密钥等敏感信息。
