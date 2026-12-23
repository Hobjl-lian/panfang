//! 安卓更新界面只使用检查结果中的夸克分享地址，不向界面提供 APK 直链。

use serde_json::{json, Value};
use tauri::{Emitter, Manager};

use crate::bridge::AppState;

/// 本机版本（版本号三处同步：tauri.conf.json / Cargo.toml / ui-react 的 package.json）
const LOCAL_VERSION: &str = env!("CARGO_PKG_VERSION");

/// 下载进度事件（界面监听它画进度）
const PROGRESS_EVENT: &str = "wf-app-update-progress";

fn parse_semver(s: &str) -> Option<(u64, u64, u64)> {
    let mut it = s.trim().trim_start_matches('v').split('.');
    let a = it.next()?.parse().ok()?;
    let b = it.next()?.parse().ok()?;
    let c = it
        .next()
        .unwrap_or("0")
        .split(|ch: char| !ch.is_ascii_digit())
        .next()?
        .parse()
        .unwrap_or(0);
    Some((a, b, c))
}

fn semver_gt(a: &str, b: &str) -> bool {
    match (parse_semver(a), parse_semver(b)) {
        (Some(x), Some(y)) => x > y,
        _ => false,
    }
}

/// 本机安装信息（versionCode + 未知来源授权）。桌面端返回默认值，好让「检查更新」也能在桌面联调。
#[cfg(target_os = "android")]
fn local_status(app: &tauri::AppHandle) -> Result<apkinstaller::ApkStatus, String> {
    use apkinstaller::ApkInstallerExt;
    app.apk_installer().status()
}

#[cfg(not(target_os = "android"))]
fn local_status(_app: &tauri::AppHandle) -> Result<apkinstaller::ApkStatus, String> {
    Ok(apkinstaller::ApkStatus::default())
}

/// GET /v1/app/latest：返回 Some(JSON) 或 None（服务端还没有发布过版本）。
///
/// 网络抖动（手机信号切换、地铁进隧道）与 nginx 限流（429/503：同一出口 IP 的并发连接被
/// 自己的集市封面图打满时会连累到这一条）都是**一过性**的，所以这里统一再试一次；
/// 仍然是失败才把原因交给界面。
async fn fetch_latest(base: &str) -> Result<Option<Value>, String> {
    let url = format!("{}/v1/app/latest", base.trim_end_matches('/'));
    let mut last_err = "连不上更新服务器，请检查网络后重试".to_string();
    for attempt in 0..2u32 {
        if attempt > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(600)).await;
        }
        let resp = match crate::paid::http()
            .map_err(|e| format!("{e:#}"))?
            .get(&url)
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => {
                last_err = "连不上更新服务器，请检查网络后重试".to_string();
                continue;
            }
        };
        let code = resp.status().as_u16();
        if code == 404 {
            return Ok(None);
        }
        if resp.status().is_success() {
            let d: Value = resp
                .json()
                .await
                .map_err(|_| "更新信息解析失败".to_string())?;
            return Ok(Some(d));
        }
        if code == 429 || code >= 500 {
            last_err = format!("更新服务正忙（HTTP {code}），请稍后重试");
            continue;
        }
        return Err(format!("更新服务器返回 HTTP {code}"));
    }
    Err(last_err)
}

/// 下载安装包用的客户端：复用连接池，超时放宽到 10 分钟。
fn http_download() -> Result<reqwest::Client, String> {
    static DL_CLIENT: std::sync::OnceLock<Result<reqwest::Client, String>> =
        std::sync::OnceLock::new();
    DL_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(concat!("Panfang/", env!("CARGO_PKG_VERSION"), " (watchface-installer)"))
                // reqwest 对初始请求和每次重定向都执行 HTTPS 限制。
                .https_only(!cfg!(debug_assertions))
                .timeout(std::time::Duration::from_secs(600))
                .build()
                .map_err(|e| format!("创建下载客户端失败：{e}"))
        })
        .clone()
}

/// 安装包落盘的目录：内部 cacheDir（由插件给出）→ FileProvider 的 `<cache-path>` 正好覆盖它；
/// 插件调用失败或非安卓端时才退回 Tauri 的 cache_dir()（安卓上是**外部** cache，插件里还有一层兜底）。
fn download_dir(_app: &tauri::AppHandle) -> std::path::PathBuf {
    #[cfg(target_os = "android")]
    {
        use apkinstaller::ApkInstallerExt;
        if let Ok(p) = _app.apk_installer().internal_cache_dir() {
            if !p.trim().is_empty() {
                return std::path::PathBuf::from(p);
            }
        }
    }
    _app.path()
        .cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
}

/// 检查更新（不下载）。`available=false` 时界面显示「已是最新版本」。
#[tauri::command]
pub async fn app_update_check(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Value, String> {
    let base = crate::paid::service_base(&state)?;
    let st = local_status(&app)?;
    let mut out = json!({
        "current": LOCAL_VERSION,
        "current_code": st.version_code,
        "can_install": st.can_install,
        "available": false,
        "mandatory": false,
    });
    let Some(d) = fetch_latest(&base).await? else {
        out["no_release"] = json!(true);
        return Ok(out);
    };
    let (remote_name, remote_code, min_code) = release_info(&d)
        .ok_or_else(|| "更新信息不完整，请稍后重试".to_string())?;
    // 兜底防「永远提示有新版本」：名字与本机相同就当已是最新（哪怕服务端 version_code 填错了）
    let same_name = remote_name == LOCAL_VERSION;
    let available = !same_name && (remote_code > st.version_code || semver_gt(remote_name, LOCAL_VERSION));
    out["available"] = json!(available);
    out["mandatory"] = json!(available && min_code > st.version_code);
    out["version_name"] = d["version_name"].clone();
    out["version_code"] = d["version_code"].clone();
    out["notes"] = d["notes"].clone();
    out["size"] = d["size"].clone();
    out["sha256"] = d["sha256"].clone();
    out["silent"] = json!(d["silent"].as_bool().unwrap_or(false));
    if let Some(url) = d["quark_share_url"].as_str().filter(|url| valid_quark_share_url(url)) {
        out["quark_share_url"] = json!(url);
    }
    Ok(out)
}

// 异常响应不能被解释成「已是最新」，否则会清除本地强更状态。
fn release_info(d: &Value) -> Option<(&str, i64, i64)> {
    let name = d["version_name"].as_str()?;
    let code = d["version_code"].as_i64()?;
    let min = d["min_version_code"].as_i64()?;
    (parse_semver(name).is_some() && code > 0 && (0..=code).contains(&min))
        .then_some((name, code, min))
}

fn valid_quark_share_url(url: &str) -> bool {
    url.strip_prefix("https://pan.quark.cn/s/")
        .is_some_and(|id| {
            let id = id.strip_suffix('/').unwrap_or(id);
            !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric())
        })
}

/// 校验一条下载地址：必须 https（调试态本地开发例外）且与授权服务同源。
fn valid_apk_url(u: &str, base_host: Option<&str>) -> Result<String, String> {
    let p = url::Url::parse(u).map_err(|_| "更新下载地址格式非法".to_string())?;
    if cfg!(not(debug_assertions)) && p.scheme() != "https" {
        return Err("安全限制：仅允许通过 HTTPS 下载更新包".into());
    }
    if p.host_str() != base_host {
        return Err("安全限制：更新包域名与官方服务不一致".into());
    }
    Ok(u.to_string())
}

/// 下载候选地址：主地址在前，`/app/latest.apk` 永久链接兜底在后。
///
/// 主地址不合格 → 直接报错（保持原来的强校验语义）；兜底地址不合格 → 静默丢掉，
/// 不让一条备选把整次下载拖死。
fn apk_url_candidates(base: &str, primary: &str) -> Result<Vec<String>, String> {
    let base_host = url::Url::parse(base)
        .map_err(|_| "服务地址格式非法".to_string())?
        .host_str()
        .map(str::to_string);
    let mut out = vec![valid_apk_url(primary, base_host.as_deref())?];
    // latest.apk 会再次跳转到镜像。优先让版本文件从主站直发。
    let mut origin = url::Url::parse(&out[0]).map_err(|_| "更新下载地址格式非法".to_string())?;
    if !origin.query_pairs().any(|(key, _)| key == "mirror_origin") {
        origin.query_pairs_mut().append_pair("mirror_origin", "1");
        out.push(origin.to_string());
    }
    let fallback = format!("{}/app/latest.apk", base.trim_end_matches('/'));
    if let Ok(u) = valid_apk_url(&fallback, base_host.as_deref()) {
        if !out.iter().any(|x| x == &u) {
            out.push(u);
        }
    }
    Ok(out)
}

/// 单次下载尝试：流式写进 `dst`，边写边算 sha256（不整包攒内存）。
/// 成功返回（收到的字节数，sha256 十六进制）；失败删掉半截文件并给出可展示的原因。
async fn fetch_apk_to(
    app: &tauri::AppHandle,
    url: &str,
    dst: &std::path::Path,
    total_hint: u64,
) -> Result<(u64, String), String> {
    use sha2::{Digest, Sha256};
    use std::io::Write as _;

    let mut resp = http_download()?
        .get(url)
        .send()
        .await
        .map_err(|_| "下载安装包失败，请检查网络后重试".to_string())?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("下载安装包失败（HTTP {}）", status.as_u16()));
    }

    const MAX_APK_BYTES: u64 = 256 * 1024 * 1024;
    const TOO_LARGE: &str = "安装包超过 256 MiB，已停止下载";
    if resp.content_length().is_some_and(|len| len > MAX_APK_BYTES) {
        return Err(TOO_LARGE.into());
    }
    let mut file = std::fs::File::create(dst).map_err(|e| format!("创建临时包失败：{e}"))?;
    let mut hasher = Sha256::new();
    let mut received: u64 = 0;
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if chunk.len() as u64 > MAX_APK_BYTES - received {
                    drop(file);
                    let _ = std::fs::remove_file(dst);
                    return Err(TOO_LARGE.into());
                }
                if let Err(e) = file.write_all(&chunk) {
                    let _ = std::fs::remove_file(dst);
                    return Err(format!("写入安装包失败：{e}"));
                }
                hasher.update(&chunk);
                received += chunk.len() as u64;
                let percent = if total_hint > 0 {
                    ((received as f64 / total_hint as f64) * 100.0).min(100.0).round() as u64
                } else {
                    0
                };
                let _ = app.emit(
                    PROGRESS_EVENT,
                    json!({ "sent": received, "total": total_hint, "percent": percent }),
                );
            }
            Ok(None) => break,
            Err(_) => {
                let _ = std::fs::remove_file(dst);
                return Err("下载中断，请重试".to_string());
            }
        }
    }
    let _ = file.sync_all();
    drop(file);
    Ok((received, hex::encode(hasher.finalize())))
}

/// 下载最新版 APK 到 cacheDir（流式写盘 + 流式 sha256 校验，不整包攒内存），返回可交给安装器的路径。
#[tauri::command]
pub async fn app_update_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Value, String> {
    let base = crate::paid::service_base(&state)?;
    let d = fetch_latest(&base)
        .await?
        .ok_or_else(|| "服务端还没有发布过版本".to_string())?;
    let remote_name = d["version_name"].as_str().unwrap_or("").to_string();
    let remote_code = d["version_code"].as_i64().unwrap_or(0);
    let st = local_status(&app).unwrap_or_default();
    if remote_name == LOCAL_VERSION || (remote_code <= st.version_code && !semver_gt(&remote_name, LOCAL_VERSION)) {
        return Err("当前已是最新版本，无需下载".into());
    }

    let url = d["url"].as_str().unwrap_or_default().trim().to_string();
    let want_sha = d["sha256"].as_str().unwrap_or_default().trim().to_ascii_lowercase();
    let total = d["size"].as_u64().unwrap_or(0);
    if url.is_empty() {
        return Err("更新信息缺少下载地址".into());
    }
    if want_sha.len() != 64 || !want_sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("更新信息缺少有效的校验指纹，已拒绝下载".into());
    }
    let candidates = apk_url_candidates(&base, &url)?;

    let dir = download_dir(&app).join("updates");
    std::fs::create_dir_all(&dir).map_err(|e| format!("建缓存目录失败：{e}"))?;
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) == Some("apk")
                || p.extension().and_then(|s| s.to_str()) == Some("part")
            {
                let _ = std::fs::remove_file(p);
            }
        }
    }
    let raw_name = url
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty() && s.ends_with(".apk"))
        .unwrap_or("panfang-update.apk");
    let file_name: String = raw_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    let path = dir.join(&file_name);
    let tmp_path = dir.join(format!("{file_name}.part"));

    // 每条线路只尝试一次。
    let mut last_err = "下载安装包失败，请检查网络后重试".to_string();
    for cand in &candidates {
        match fetch_apk_to(&app, cand, &tmp_path, total).await {
            Ok((received, got_sha)) => {
                if got_sha != want_sha {
                    let _ = std::fs::remove_file(&tmp_path);
                    last_err = "安装包校验失败（下载内容与服务端不一致），请重试".into();
                    continue;
                }
                std::fs::rename(&tmp_path, &path).map_err(|e| {
                    let _ = std::fs::remove_file(&tmp_path);
                    format!("保存安装包失败：{e}")
                })?;
                return Ok(json!({
                    "path": path.to_string_lossy(),
                    "version_name": d["version_name"].clone(),
                    "size": received,
                }));
            }
            Err(e) => {
                let _ = std::fs::remove_file(&tmp_path);
                last_err = e;
            }
        }
    }
    Err(last_err)
}

/// 调起系统安装器。
/// - 还没给「安装未知来源应用」授权 → 打开设置页并回 `needs_permission=true`（界面提示回来再点一次）
/// - 已授权 → 直接调起安装器，回 `launched=true`
///
/// 注意：用户点完安装器里的「安装」，系统会杀掉本进程；重开就是新版本了。
#[tauri::command]
pub async fn app_update_install(app: tauri::AppHandle, path: String) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use apkinstaller::ApkInstallerExt;
        let updates_dir = download_dir(&app).join("updates");
        let root_canon = std::fs::canonicalize(&updates_dir)
            .map_err(|_| "更新包目录不存在，请重新下载".to_string())?;
        let target_canon = std::fs::canonicalize(&path)
            .map_err(|_| "安装包不存在，请重新下载".to_string())?;
        if !target_canon.starts_with(&root_canon)
            || target_canon.extension().and_then(|s| s.to_str()) != Some("apk")
        {
            return Err("安全限制：非法的安装包路径".into());
        }
        let st = local_status(&app).unwrap_or_default();
        if !st.can_install {
            let _ = app.apk_installer().open_install_settings();
            return Ok(json!({ "needs_permission": true }));
        }
        app.apk_installer()
            .install(&target_canon.to_string_lossy())?;
        Ok(json!({ "launched": true }))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, path);
        Err("安装更新仅支持安卓版".into())
    }
}

#[cfg(test)]
mod tests {
    use super::{apk_url_candidates, release_info};

    const BASE: &str = "https://shop.example.com";

    #[test]
    fn incomplete_release_cannot_clear_a_mandatory_update() {
        let mut d = serde_json::json!({"version_name":"0.6.1","version_code":6001});
        assert_eq!(release_info(&d), None);
        d["min_version_code"] = 6002.into();
        assert_eq!(release_info(&d), None);
        d["min_version_code"] = 6001.into();
        assert_eq!(release_info(&d), Some(("0.6.1", 6001, 6001)));
        d["min_version_code"] = 0.into();
        assert_eq!(release_info(&d), Some(("0.6.1", 6001, 0)));
    }

    #[test]
    fn primary_first_then_permanent_link() {
        let got = apk_url_candidates(BASE, "https://shop.example.com/app/1.2.3.apk").unwrap();
        assert_eq!(
            got,
            vec![
                "https://shop.example.com/app/1.2.3.apk".to_string(),
                "https://shop.example.com/app/1.2.3.apk?mirror_origin=1".to_string(),
                "https://shop.example.com/app/latest.apk".to_string(),
            ]
        );
    }

    #[test]
    fn primary_on_another_host_is_rejected() {
        // 主地址不同源 = 直接报错（保持原来的强校验语义，不静默降级）
        assert!(apk_url_candidates(BASE, "https://evil.example.net/x.apk").is_err());
    }

    #[test]
    fn same_url_is_not_duplicated() {
        let got = apk_url_candidates(BASE, "https://shop.example.com/app/latest.apk").unwrap();
        assert_eq!(got.len(), 2);
    }

    #[test]
    fn trailing_slash_on_base_is_tolerated() {
        let got = apk_url_candidates("https://shop.example.com/", "https://shop.example.com/app/x.apk")
            .unwrap();
        assert_eq!(got[2], "https://shop.example.com/app/latest.apk");
    }
}
