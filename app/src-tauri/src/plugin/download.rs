use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

pub(super) const LIMIT: u64 = 128 * 1024 * 1024;
const MARKET_API_HOST: &str = "api.hobjl-shop.top";
const MARKET_API_MAX_REQ_BYTES: usize = 256 * 1024;
const MARKET_API_MAX_RESP_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug)]
pub(super) struct TemporaryFile(pub(super) PathBuf);

impl TemporaryFile {
    pub(super) fn new(directory: &Path, extension: &str) -> Self {
        Self(directory.join(format!("{}.{extension}", uuid::Uuid::new_v4())))
    }

    pub(super) fn keep(mut self) -> PathBuf {
        std::mem::take(&mut self.0)
    }
}

impl Drop for TemporaryFile {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = std::fs::remove_file(&self.0);
        }
    }
}

fn allowed(url: &Url) -> bool {
    url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && (url.scheme() == "https"
            || (cfg!(debug_assertions)
                && url.scheme() == "http"
                && url.host_str() == Some("127.0.0.1")))
}

pub(super) fn parse_url(value: &str) -> Result<Url, String> {
    Url::parse(value)
        .ok()
        .filter(allowed)
        .ok_or_else(|| "下载地址必须使用 HTTPS".into())
}

pub(super) fn parse_hash(value: &str) -> Result<[u8; 32], String> {
    let mut hash = [0; 32];
    hex::decode_to_slice(value, &mut hash).map_err(|_| "SHA-256 格式无效")?;
    Ok(hash)
}

/// Read once so installation and Kill Switch use the digest of the exact same plaintext.
pub(super) async fn read_abp(path: &Path) -> Result<(Vec<u8>, [u8; 32]), String> {
    use tokio::io::AsyncReadExt;
    let file = tokio::fs::File::open(path).await.map_err(|err| err.to_string())?;
    let mut bytes = Vec::new();
    file.take(LIMIT + 1).read_to_end(&mut bytes).await.map_err(|err| err.to_string())?;
    if bytes.is_empty() || bytes.len() as u64 > LIMIT {
        return Err("请选择不超过 128 MiB 的 .abp 插件文件".into());
    }
    let hash = Sha256::digest(&bytes).into();
    Ok((bytes, hash))
}

pub(super) async fn download_verified(
    urls: &[Url],
    directory: &Path,
    extension: &str,
    expected: [u8; 32],
    expected_bytes: Option<u64>,
    mut progress: impl FnMut(u64, bool),
) -> Result<TemporaryFile, String> {
    tokio::fs::create_dir_all(directory)
        .await
        .map_err(|e| e.to_string())?;
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(600))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 8 && allowed(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("invalid download redirect")
            }
        }))
        .build()
        .map_err(|_| "无法初始化下载客户端")?;
    let mut error = "缺少有效下载地址".to_owned();
    for url in urls {
        progress(0, false);
        let file = TemporaryFile::new(directory, extension);
        match download_one(
            &client,
            url,
            &file.0,
            expected,
            expected_bytes,
            &mut progress,
        )
        .await
        {
            Ok(()) => return Ok(file),
            Err(reason) => error = reason,
        }
    }
    Err(error)
}

async fn download_one(
    client: &Client,
    url: &Url,
    path: &Path,
    expected: [u8; 32],
    expected_bytes: Option<u64>,
    progress: &mut impl FnMut(u64, bool),
) -> Result<(), String> {
    crate::integrity::resource_check()?;
    let mut response = client
        .get(url.clone())
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| "下载请求失败")?;
    let limit = expected_bytes.unwrap_or(LIMIT);
    if response.content_length().is_some_and(|bytes| {
        bytes > limit || expected_bytes.is_some_and(|expected| expected != bytes)
    }) {
        return Err("下载文件大小不符".into());
    }
    let output = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    let mut output = tokio::fs::File::from_std(output);
    let mut hash = Sha256::new();
    let mut size = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|_| "下载连接中断")? {
        size += chunk.len() as u64;
        if size > limit {
            return Err("下载文件大小超限".into());
        }
        hash.update(&chunk);
        output.write_all(&chunk).await.map_err(|e| e.to_string())?;
        progress(size, false);
    }
    progress(size, true);
    if size == 0 || expected_bytes.is_some_and(|bytes| bytes != size) {
        return Err("下载文件大小不符".into());
    }
    if <[u8; 32]>::from(hash.finalize()) != expected {
        return Err("下载文件 SHA-256 校验失败".into());
    }
    output.flush().await.map_err(|e| e.to_string())?;
    output.sync_all().await.map_err(|e| e.to_string())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginMarketHttpRequest {
    pub url: String,
    pub method: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginMarketHttpResponse {
    pub status: u16,
    pub etag: Option<String>,
    pub body: String,
}

fn parse_market_api_url(value: &str) -> Result<Url, String> {
    let url = Url::parse(value.trim()).map_err(|_| "插件市场请求地址格式无效".to_string())?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err("插件市场请求地址不允许包含凭据".into());
    }
    let host_ok = (url.scheme() == "https" && url.host_str() == Some(MARKET_API_HOST))
        || (cfg!(debug_assertions)
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1"));
    if !host_ok {
        return Err("插件市场请求目标不在允许范围内".into());
    }
    let path = url.path();
    let has_dotdot = url
        .path_segments()
        .is_some_and(|mut segs| segs.any(|s| s == ".."));
    if !path.starts_with("/v1/plugins/") || has_dotdot {
        return Err("插件市场请求路径不在允许范围内".into());
    }
    Ok(url)
}

async fn execute_market_http(req: PluginMarketHttpRequest) -> Result<PluginMarketHttpResponse, String> {
    let url = parse_market_api_url(&req.url)?;
    let method = match req.method.trim().to_ascii_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        _ => return Err("仅支持 GET 或 POST 请求".into()),
    };
    if let Some(body) = req.body.as_ref() {
        if body.len() > MARKET_API_MAX_REQ_BYTES {
            return Err("请求体过大".into());
        }
    }

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法初始化插件市场网络客户端".to_string())?;

    if url.path().ends_with("/download") {
        crate::integrity::resource_check()?;
    }
    let mut builder = client.request(method, url)
        .header("X-Panfang-App-Version", env!("CARGO_PKG_VERSION"));
    for (k, v) in &req.headers {
        let key = k.trim().to_ascii_lowercase();
        let allowed_header = matches!(
            key.as_str(),
            "accept" | "content-type" | "if-none-match"
        );
        if allowed_header {
            builder = builder.header(key.as_str(), v.trim());
        }
    }
    if let Some(body) = req.body {
        builder = builder.body(body);
    }

    let mut resp = builder
        .send()
        .await
        .map_err(|err| format!("无法连接插件市场：{err}"))?;
    let status = resp.status().as_u16();
    if status == 426 {
        crate::integrity::request_upgrade();
    }
    let etag = resp
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    if resp
        .content_length()
        .is_some_and(|len| len as usize > MARKET_API_MAX_RESP_BYTES)
    {
        return Err("插件市场响应体超过上限".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|err| format!("读取插件市场响应中断：{err}"))?
    {
        if bytes.len() + chunk.len() > MARKET_API_MAX_RESP_BYTES {
            return Err("插件市场响应体超过上限".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = String::from_utf8(bytes).map_err(|_| "插件市场响应编码无效".to_string())?;
    Ok(PluginMarketHttpResponse { status, etag, body })
}

/// 经由 Rust 原生客户端转发 `/v1/plugins/*` 请求，彻底规避 Android Tauri WebView 跨域（CORS）拦截。
#[tauri::command]
pub async fn plugin_market_request(
    window: super::MainWindow,
    req: PluginMarketHttpRequest,
) -> Result<PluginMarketHttpResponse, String> {
    super::require_main(&window)?;
    execute_market_http(req).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            let dir =
                std::env::temp_dir().join(format!("panfang-download-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&dir).unwrap();
            Self(dir)
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn server() -> (TcpListener, Url) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!(
            "http://{}/download",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        (listener, url)
    }

    fn serve(responses: Vec<&'static [u8]>) -> Url {
        let (listener, url) = server();
        std::thread::spawn(move || {
            for body in responses {
                let (mut connection, _) = listener.accept().unwrap();
                connection
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let _ = connection.read(&mut [0; 4096]);
                write!(
                    connection,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )
                .unwrap();
                connection.write_all(body).unwrap();
            }
        });
        url
    }

    #[tokio::test]
    async fn invalid_hash_preserves_current_asset_and_fallback_replaces_it_atomically() {
        let dir = TestDir::new();
        let asset = dir.0.join("asset.zip");
        std::fs::write(&asset, b"old").unwrap();
        let hash = Sha256::digest(b"new").into();
        assert!(
            download_verified(
                &[serve(vec![b"bad"])],
                &dir.0,
                "part",
                hash,
                Some(3),
                |_, _| {}
            )
            .await
            .unwrap_err()
            .contains("SHA-256")
        );
        assert_eq!(std::fs::read(&asset).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), 1);
        let url = serve(vec![b"bad", b"new"]);
        let downloaded = download_verified(
            &[url.clone(), url],
            &dir.0,
            "part",
            hash,
            Some(3),
            |_, _| {},
        )
        .await
        .unwrap();
        assert_eq!(std::fs::read(&asset).unwrap(), b"old");
        std::fs::rename(&downloaded.0, &asset).unwrap();
        assert_eq!(std::fs::read(&asset).unwrap(), b"new");
    }

    #[tokio::test]
    async fn canceled_stream_cleans_partial_and_can_restart() {
        let dir = TestDir::new();
        let (listener, url) = server();
        let (close, released) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            let _ = connection.read(&mut [0; 4096]);
            connection
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nn")
                .unwrap();
            let _ = released.recv_timeout(Duration::from_secs(5));
        });
        let hash = Sha256::digest(b"new").into();
        let (progress, mut started) = tokio::sync::watch::channel(0);
        let urls = [url];
        let mut download = Box::pin(download_verified(
            &urls,
            &dir.0,
            "part",
            hash,
            Some(3),
            move |bytes, _| {
                progress.send_replace(bytes);
            },
        ));
        tokio::select! {
            result = &mut download => panic!("transfer ended before cancellation: {result:?}"),
            result = tokio::time::timeout(Duration::from_secs(3), started.wait_for(|sent| *sent == 1)) => {
                result.unwrap().unwrap();
            }
        }
        drop(download);
        close.send(()).unwrap();
        server.join().unwrap();
        assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), 0);
        let done = download_verified(
            &[serve(vec![b"new"])],
            &dir.0,
            "part",
            hash,
            Some(3),
            |_, _| {},
        )
        .await
        .unwrap();
        assert_eq!(std::fs::read(&done.0).unwrap(), b"new");
    }

    #[test]
    fn rejects_untrusted_urls_and_invalid_hashes() {
        assert!(parse_url("https://example.invalid/package.abp").is_ok());
        assert!(parse_url("http://example.invalid/package.abp").is_err());
        assert!(parse_url("file:///package.abp").is_err());
        assert!(parse_url("https://user@example.invalid/package.abp").is_err());
        assert!(parse_hash("abcd").is_err());
    }

    #[test]
    fn validates_market_api_urls_strictly() {
        assert!(parse_market_api_url("https://api.hobjl-shop.top/v1/plugins/list?page=1").is_ok());
        assert!(parse_market_api_url("https://api.hobjl-shop.top/v1/plugins/updates").is_ok());
        assert!(parse_market_api_url("http://api.hobjl-shop.top/v1/plugins/list").is_err());
        assert!(parse_market_api_url("https://api.hobjl-shop.top/admin/plugins").is_err());
        assert!(parse_market_api_url("https://api.hobjl-shop.top/v1/plugins/../admin").is_err());
        assert!(parse_market_api_url("https://evil.example/v1/plugins/list").is_err());
        assert!(parse_market_api_url("https://u:p@api.hobjl-shop.top/v1/plugins/list").is_err());
    }

    #[tokio::test]
    async fn market_http_returns_status_etag_and_body() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let _ = conn.read(&mut [0; 4096]);
            let body = r#"{"items":[],"total":0}"#;
            write!(
                conn,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nETag: W/\"rev-1\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            )
            .unwrap();
        });
        let resp = execute_market_http(PluginMarketHttpRequest {
            url: format!("http://{addr}/v1/plugins/list"),
            method: "GET".into(),
            headers: HashMap::from([(
                "X-Panfang-App-Version".into(),
                "0.6.0".into(),
            )]),
            body: None,
        })
        .await
        .unwrap();
        handle.join().unwrap();
        assert_eq!(resp.status, 200);
        assert_eq!(resp.etag.as_deref(), Some("W/\"rev-1\""));
        assert_eq!(resp.body, r#"{"items":[],"total":0}"#);
    }
}
