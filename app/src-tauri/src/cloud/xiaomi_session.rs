use super::{LOGIN_UA, MiAccountToken, TwoFaState};
use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use reqwest::header::{CONTENT_TYPE, COOKIE, HeaderMap, HeaderValue, LOCATION, SET_COOKIE};
use reqwest_cookie_store::{CookieStore, RawCookie};
use serde_json::Value;
use sha1::{Digest as _, Sha1};
use std::{collections::HashMap, fmt, time::Duration};
use url::Url;

const SDK_VERSION: &str = "accountsdk-18.8.15";
const SID: &str = "miothealth";
const STS_HOST: &str = "sts-hlth.io.mi.com";
const STS_PATH: &str = "/healthapp/sts";
const STS_TOKEN_HEADER: &str = "miothealth_serviceToken";
pub(super) const ACCOUNT_LOGIN: &str = "https://account.xiaomi.com/pass/serviceLogin";
pub(super) const STS_CALLBACK: &str = "https://sts-hlth.io.mi.com/healthapp/sts";
pub(super) const DEVICE_LIST_URL: &str = "https://hlth.io.mi.com/app/v1/source/get_source_list";
pub(super) const ACCOUNT_COOKIE_URLS: &[&str] = &[
    ACCOUNT_LOGIN,
    "https://account.xiaomi.com/pass/serviceLoginAuth2",
    "https://account.xiaomi.com/",
];

#[derive(Debug)]
pub(super) struct Failure {
    stage: &'static str,
    reason: &'static str,
    number: Option<(&'static str, u64)>,
}

impl Failure {
    pub(super) fn new(stage: &'static str, reason: &'static str) -> Self {
        Self {
            stage,
            reason,
            number: None,
        }
    }

    pub(super) fn with_number(mut self, name: &'static str, value: u64) -> Self {
        self.number = Some((name, value));
        self
    }

    fn status(stage: &'static str, status: reqwest::StatusCode) -> Self {
        Self::new(stage, "http_status").with_number("status", status.as_u16().into())
    }

    pub(super) fn request(stage: &'static str, err: &reqwest::Error) -> Self {
        if let Some(status) = err.status() {
            return Self::status(stage, status);
        }
        let reason = if err.is_timeout() {
            "timeout"
        } else if err.is_connect() || err.is_request() {
            "connection"
        } else if err.is_body() || err.is_decode() {
            "read_response"
        } else {
            "http_client"
        };
        Self::new(stage, reason)
    }

    pub(super) fn message(&self) -> &'static str {
        if matches!(self.number, Some(("status", 401 | 403))) {
            return "小米服务拒绝了登录会话，请重新登录";
        }
        match (self.stage, self.reason) {
            (_, "timeout") => "连接小米服务超时，请稍后重试",
            (_, "connection") => "无法连接小米服务，请检查网络后重试",
            (_, "verification_required") => "小米账号还需安全验证，请重新登录并完成验证",
            (_, "invalid_credentials") => "账号或密码不正确，请确认后重试",
            ("device_list", _) => "小米设备列表读取失败，请稍后重试",
            ("browser", "closed") => "登录窗口已关闭，请重新登录",
            ("browser", "wait_timeout") => "等待小米账号登录超时，请重新登录",
            ("browser", _) => "未能读取小米登录会话，请重新登录",
            _ => "小米登录会话换取失败，请重新登录",
        }
    }

    pub(super) fn restore_message(&self) -> &'static str {
        if matches!(
            self.reason,
            "credentials_required"
                | "verification_required"
                | "missing_user_id"
                | "missing_pass_token"
        ) || matches!(self.number, Some(("status", 401 | 403)))
        {
            "XIAOMI_SESSION_EXPIRED: 小米登录已失效"
        } else if matches!(self.reason, "timeout" | "connection" | "read_response") {
            "XIAOMI_NETWORK_FAILED: 无法连接小米服务"
        } else {
            "XIAOMI_DEVICE_LIST_FAILED: 暂时无法拉取小米设备列表"
        }
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // 用冒号而非等号，避免被 diag.rs 的敏感参数脱敏规则把 reason=missing_ssecurity 误杀为 [已隐藏]
        write!(f, "stage:{} err:{}", self.stage, self.reason)?;
        if let Some((name, value)) = self.number {
            write!(f, " {name}:{value}")?;
        }
        Ok(())
    }
}

impl std::error::Error for Failure {}

#[derive(Default)]
pub(super) struct AccountCookies(HashMap<String, String>);

impl AccountCookies {
    pub(super) fn extend_from_url(
        &mut self,
        address: &str,
        cookies: impl IntoIterator<Item = (String, String)>,
    ) {
        for (name, value) in cookies {
            if address != ACCOUNT_LOGIN
                && !matches!(
                    name.as_str(),
                    "userId" | "passToken" | "cUserId" | "deviceId"
                )
            {
                continue;
            }
            if !name.is_empty()
                && valid_cookie_value(&value)
                && name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
            {
                // 先取实际 serviceLogin 路径。其它路径只补缺失的账号字段。
                self.0.entry(name).or_insert(value);
            }
        }
    }

    fn get(&self, name: &str) -> &str {
        self.0.get(name).map(String::as_str).unwrap_or_default()
    }

    pub(super) fn validate(&self) -> Result<(), Failure> {
        if self.get("passToken").is_empty() {
            return Err(Failure::new("browser", "missing_pass_token"));
        }
        if self
            .get("userId")
            .parse::<u64>()
            .ok()
            .filter(|id| *id != 0)
            .is_none()
        {
            return Err(Failure::new("browser", "missing_user_id"));
        }
        Ok(())
    }

    /// 只向小米 `serviceLogin?_json=true` 发送纯净的 App SDK 账号白名单 Cookie，
    /// 彻底剔除 WebView 写入的 `pass_ua=web` 等网页端 Cookie（避免小米降级为网页会话而不下发 `ssecurity`）。
    fn request_header(&self, device_id: &str) -> Result<HeaderValue, Failure> {
        let mut parts = Vec::with_capacity(5);
        for name in ["userId", "passToken", "cUserId"] {
            let value = self.get(name);
            if !value.is_empty() {
                parts.push(format!("{name}={value}"));
            }
        }
        parts.push(format!("deviceId={device_id}"));
        parts.push(format!("sdkVersion={SDK_VERSION}"));
        let mut header = HeaderValue::from_str(&parts.join("; "))
            .map_err(|_| Failure::new("service_login", "invalid_cookie_header"))?;
        header.set_sensitive(true);
        Ok(header)
    }
}

fn is_cookie_byte(b: u8) -> bool {
    matches!(b, 0x21 | 0x23..=0x2b | 0x2d..=0x3a | 0x3c..=0x5b | 0x5d..=0x7e)
}

pub(super) fn valid_cookie_value(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(is_cookie_byte)
}

const fn nonempty(value: &str) -> Option<&str> {
    if value.is_empty() { None } else { Some(value) }
}

fn json_str<'a>(value: &'a Value, name: &str) -> Option<&'a str> {
    nonempty(value[name].as_str()?.trim())
}

fn json_u64(value: &Value, name: &str) -> Option<u64> {
    value[name]
        .as_u64()
        .or_else(|| json_str(value, name)?.parse().ok())
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    nonempty(headers.get(name)?.to_str().ok()?.trim())
}

fn cookie_from_store(store: &CookieStore, url: &Url, name: &str) -> Option<String> {
    store
        .get_request_values(url)
        .find(|(key, value)| *key == name && valid_cookie_value(value))
        .map(|(_, value)| value.to_owned())
}

struct Session {
    token: MiAccountToken,
    location: String,
    nonce: u64,
}

fn parse_service_login(
    body: &str,
    headers: &HeaderMap,
    cookies: &AccountCookies,
    store: &CookieStore,
    url: &Url,
    device_id: String,
) -> Result<Session, Failure> {
    let stage = "service_login";
    let body = body.trim_start();
    let payload: Value = serde_json::from_str(body.strip_prefix("&&&START&&&").unwrap_or(body))
        .map_err(|_| Failure::new(stage, "invalid_json"))?;
    let code = json_u64(&payload, "code").ok_or_else(|| Failure::new(stage, "missing_code"))?;
    if json_str(&payload, "notificationUrl").is_some_and(|url| url != "null") {
        return Err(Failure::new(stage, "verification_required").with_number("code", code));
    }
    if code != 0 {
        let reason = if code == 87001 {
            "verification_required"
        } else if json_str(&payload, "_sign").is_some() {
            "credentials_required"
        } else {
            "xiaomi_rejected"
        };
        return Err(Failure::new(stage, reason).with_number("code", code));
    }
    let extension: Value = header_str(headers, "extension-pragma")
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_default();
    let account_field = |name| {
        header_str(headers, name)
            .or_else(|| json_str(&payload, name))
            .filter(|value| valid_cookie_value(value) && *value != "null")
            .map(str::to_owned)
            .or_else(|| cookie_from_store(store, url, name))
            .unwrap_or_else(|| cookies.get(name).to_owned())
    };
    let user_id = header_str(headers, "userId")
        .and_then(|value| value.parse::<u64>().ok())
        .or_else(|| json_u64(&payload, "userId"))
        .filter(|id| *id != 0)
        .map(|id| id.to_string())
        .or_else(|| cookie_from_store(store, url, "userId"))
        .unwrap_or_else(|| cookies.get("userId").to_owned());
    if !cookies.get("userId").is_empty() && user_id != cookies.get("userId") {
        return Err(Failure::new(stage, "account_mismatch"));
    }
    let ssecurity = json_str(&payload, "ssecurity")
        .or_else(|| json_str(&extension, "ssecurity"))
        .ok_or_else(|| Failure::new(stage, "missing_ssecurity"))?;
    let location = json_str(&payload, "location")
        .filter(|value| *value != "null")
        .ok_or_else(|| Failure::new(stage, "missing_sts_location"))?;
    Ok(Session {
        token: MiAccountToken {
            user_id,
            device_id,
            ssecurity: ssecurity.to_owned(),
            service_token: String::new(),
            c_user_id: account_field("cUserId"),
            pass_token: account_field("passToken"),
            psecurity: json_str(&payload, "psecurity")
                .or_else(|| json_str(&extension, "psecurity"))
                .unwrap_or_default()
                .to_owned(),
        },
        location: location.to_owned(),
        nonce: json_u64(&payload, "nonce")
            .filter(|nonce| *nonce != 0)
            .or_else(|| json_u64(&extension, "nonce"))
            .unwrap_or_default(),
    })
}

fn new_client(stage: &'static str) -> Result<reqwest::Client, Failure> {
    reqwest::Client::builder()
        .user_agent(LOGIN_UA)
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|err| Failure::request(stage, &err))
}

fn collect_response_cookies(store: &mut CookieStore, headers: &HeaderMap, url: &Url) {
    // CookieStore::store_response_cookies logs values of non-Secure cookies at debug level.
    for raw in headers
        .get_all(SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
    {
        if let Ok(cookie) = RawCookie::parse(raw) {
            let _ = store.insert_raw(&cookie, url);
        }
    }
}

/// 生成 `serviceLogin` 请求的候选 `deviceId` 顺序：
/// 小米网页登录会自动种下 `wb_<uuid>`（Web Browser 标识），容易导致后端按网页端处理而不下发 `ssecurity`；
/// 因此遇到 `wb_` 设备号时优先用本机 App 非 `wb_` 设备号，失败时再回退浏览器原 `deviceId`。
fn candidate_device_ids<'a>(browser_id: &'a str, fallback_id: &'a str) -> Vec<&'a str> {
    let browser = nonempty(browser_id).filter(|v| valid_cookie_value(v));
    let fallback = nonempty(fallback_id).filter(|v| valid_cookie_value(v));
    let mut list = Vec::with_capacity(2);
    let browser_is_web = browser.is_some_and(|v| v.starts_with("wb_"));
    if browser_is_web {
        if let Some(id) = fallback {
            list.push(id);
        }
        if let Some(id) = browser {
            if !list.contains(&id) {
                list.push(id);
            }
        }
    } else {
        if let Some(id) = browser {
            list.push(id);
        }
        if let Some(id) = fallback {
            if !list.contains(&id) {
                list.push(id);
            }
        }
    }
    list
}

async fn exchange_once(
    client: &reqwest::Client,
    cookies: &AccountCookies,
    device_id: &str,
) -> Result<Session, Failure> {
    let stage = "service_login";
    let response = client
        .get(ACCOUNT_LOGIN)
        .query(&[("sid", SID), ("_json", "true")])
        .header(COOKIE, cookies.request_header(device_id)?)
        .send()
        .await
        .map_err(|err| Failure::request(stage, &err))?;
    if !response.status().is_success() {
        return Err(Failure::status(stage, response.status()));
    }
    let headers = response.headers().clone();
    let url = response.url().clone();
    let mut store = CookieStore::default();
    collect_response_cookies(&mut store, &headers, &url);
    let body = response
        .text()
        .await
        .map_err(|err| Failure::request(stage, &err))?;
    parse_service_login(
        &body,
        &headers,
        cookies,
        &store,
        &url,
        device_id.to_owned(),
    )
}

pub(super) async fn exchange(
    cookies: AccountCookies,
    fallback_device_id: &str,
) -> Result<MiAccountToken, Failure> {
    let stage = "service_login";
    cookies.validate()?;
    let candidates = candidate_device_ids(cookies.get("deviceId"), fallback_device_id);
    if candidates.is_empty() {
        return Err(Failure::new(stage, "missing_device_id"));
    }
    let client = new_client(stage)?;
    let mut last_err = None;
    for device_id in candidates {
        match exchange_once(&client, &cookies, device_id).await {
            Ok(session) => return finalize_2fa_session(&client, session).await,
            Err(err) => {
                // 网络中断/超时不必换 deviceId 空等重试
                if matches!(err.reason, "timeout" | "connection") {
                    return Err(err);
                }
                last_err = Some(err);
            }
        }
    }
    Err(last_err.unwrap_or_else(|| Failure::new(stage, "missing_device_id")))
}

pub(super) async fn refresh(
    token: MiAccountToken,
    fallback_device_id: &str,
) -> Result<MiAccountToken, Failure> {
    let mut cookies = AccountCookies::default();
    cookies.extend_from_url(
        ACCOUNT_LOGIN,
        [
            ("userId".into(), token.user_id),
            ("cUserId".into(), token.c_user_id),
            ("passToken".into(), token.pass_token),
            ("deviceId".into(), token.device_id),
        ],
    );
    let mut renewed = exchange(cookies, fallback_device_id).await?;
    if renewed.psecurity.is_empty() {
        renewed.psecurity = token.psecurity;
    }
    Ok(renewed)
}

pub(super) fn is_sts_callback(url: &Url) -> bool {
    is_https_origin(url) && url.host_str() == Some(STS_HOST) && url.path() == STS_PATH
}

fn is_https_origin(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

fn sts_request_url(session: &Session) -> Result<Url, Failure> {
    let stage = "sts";
    let mut url = Url::parse(&session.location)
        .ok()
        .filter(is_sts_callback)
        .ok_or_else(|| Failure::new(stage, "invalid_sts_location"))?;
    if !valid_ssecurity(&session.token.ssecurity) {
        return Err(Failure::new(stage, "invalid_ssecurity"));
    }
    if session.nonce != 0 && !url.query_pairs().any(|(name, _)| name == "clientSign") {
        let input = format!("nonce={}&{}", session.nonce, session.token.ssecurity);
        url.query_pairs_mut()
            .append_pair("clientSign", &B64.encode(Sha1::digest(input.as_bytes())));
    }
    if !url
        .query_pairs()
        .any(|(name, _)| name == "_userIdNeedEncrypt")
    {
        url.query_pairs_mut()
            .append_pair("_userIdNeedEncrypt", "true");
    }
    Ok(url)
}

fn valid_ssecurity(value: &str) -> bool {
    B64.decode(value).is_ok_and(|key| !key.is_empty())
}

fn service_token(
    headers: &HeaderMap,
    cookies: &CookieStore,
    url: &Url,
    api_url: &Url,
) -> Option<String> {
    let is_token = |value: &str| valid_cookie_value(value) && value != SID;
    [STS_TOKEN_HEADER, "serviceToken"]
        .into_iter()
        .find_map(|name| {
            header_str(headers, name)
                .filter(|value| is_token(value))
                .map(str::to_owned)
        })
        .or_else(|| {
            [STS_TOKEN_HEADER, "serviceToken"]
                .into_iter()
                .find_map(|name| {
                    cookies
                        .get_request_values(url)
                        .chain(cookies.get_request_values(api_url))
                        .find(|(key, value)| key.eq_ignore_ascii_case(name) && is_token(value))
                        .map(|(_, value)| value.to_owned())
                })
        })
}

/// `None` 表示当前响应已经签发凭证，调用方可以结束交换。
fn apply_sts_response(
    session: &mut Session,
    store: &mut CookieStore,
    url: &Url,
    api_url: &Url,
    status: reqwest::StatusCode,
    headers: &HeaderMap,
) -> Result<Option<Url>, Failure> {
    let stage = "sts";
    if !status.is_success() && !status.is_redirection() {
        return Err(Failure::status(stage, status));
    }
    collect_response_cookies(store, headers, url);
    if let Some(token) = service_token(headers, store, url, api_url) {
        session.token.service_token = token;
    }
    if let Some(c_user_id) = header_str(headers, "cUserId")
        .filter(|value| valid_cookie_value(value))
        .map(str::to_owned)
        .or_else(|| cookie_from_store(store, url, "cUserId"))
        .or_else(|| cookie_from_store(store, api_url, "cUserId"))
    {
        session.token.c_user_id = c_user_id;
    }
    // STS 可以在首跳签发完整凭证，也可能分两跳返回令牌和加密用户 ID。
    let has_token = !session.token.service_token.is_empty();
    if has_token && valid_cookie_value(&session.token.c_user_id) {
        return Ok(None);
    }
    let missing_credential = if has_token {
        "missing_c_user_id"
    } else {
        "missing_service_token"
    };
    if !status.is_redirection() {
        return Err(
            Failure::new(stage, missing_credential).with_number("status", status.as_u16().into())
        );
    }
    headers
        .get(LOCATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|next| url.join(next).ok())
        .filter(|next| {
            is_https_origin(next) && matches!(next.host_str(), Some(STS_HOST | "hlth.io.mi.com"))
        })
        .map(Some)
        .ok_or_else(|| {
            let reason = if has_token {
                missing_credential
            } else {
                "unsupported_redirect"
            };
            Failure::new(stage, reason).with_number("status", status.as_u16().into())
        })
}

async fn finalize_2fa_session(
    client: &reqwest::Client,
    mut session: Session,
) -> Result<MiAccountToken, Failure> {
    let stage = "sts";
    let mut url = sts_request_url(&session)?;
    let api_url = Url::parse(DEVICE_LIST_URL).expect("valid Xiaomi device list URL");
    let mut store = CookieStore::default();
    for (name, value) in [
        ("deviceId", session.token.device_id.as_str()),
        ("sdkVersion", SDK_VERSION),
    ] {
        if valid_cookie_value(value) {
            store
                .insert_raw(&RawCookie::new(name, value), &url)
                .map_err(|_| Failure::new(stage, "cookie_store"))?;
        }
    }
    for _ in 0..=5 {
        let mut request = client
            .get(url.clone())
            .header(CONTENT_TYPE, "application/x-www-form-urlencoded");
        let cookie_header = store
            .get_request_values(&url)
            .filter(|(_, value)| valid_cookie_value(value))
            .map(|(name, value)| format!("{name}={value}"))
            .collect::<Vec<_>>()
            .join("; ");
        if !cookie_header.is_empty() {
            let mut header = HeaderValue::from_str(&cookie_header)
                .map_err(|_| Failure::new(stage, "invalid_cookie_header"))?;
            header.set_sensitive(true);
            request = request.header(COOKIE, header);
        }
        let response = request
            .send()
            .await
            .map_err(|err| Failure::request(stage, &err))?;
        let Some(next) = apply_sts_response(
            &mut session,
            &mut store,
            &url,
            &api_url,
            response.status(),
            response.headers(),
        )?
        else {
            return Ok(session.token);
        };
        url = next;
    }
    Err(Failure::new(stage, "redirect_limit"))
}

pub(super) async fn complete_pasted_sts(
    twofa: TwoFaState,
    location: &str,
) -> Result<MiAccountToken, Failure> {
    let client = new_client("sts")?;
    finalize_2fa_session(
        &client,
        Session {
            token: MiAccountToken {
                user_id: twofa.user_id,
                device_id: twofa.device_id,
                ssecurity: twofa.ssecurity,
                service_token: String::new(),
                c_user_id: twofa.c_user_id,
                pass_token: twofa.pass_token,
                psecurity: twofa.psecurity,
            },
            location: location.trim().to_owned(),
            nonce: twofa.nonce,
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::StatusCode;

    fn cookie_pairs<const N: usize>(values: [(&str, &str); N]) -> [(String, String); N] {
        values.map(|(name, value)| (name.to_owned(), value.to_owned()))
    }

    fn account_cookies() -> AccountCookies {
        let mut cookies = AccountCookies::default();
        cookies.extend_from_url(
            ACCOUNT_LOGIN,
            cookie_pairs([
                ("passToken", "browser-pass"),
                ("userId", "123"),
                ("deviceId", "browser-id"),
            ]),
        );
        cookies
    }

    fn session(headers: &HeaderMap) -> Session {
        let account_url = Url::parse(ACCOUNT_LOGIN).unwrap();
        parse_service_login(
            r#"&&&START&&&{"code":"0","location":"https://sts-hlth.io.mi.com/healthapp/sts?ticket=demo","userId":123,"cUserId":null,"nonce":0}"#,
            headers, &account_cookies(), &CookieStore::default(), &account_url, "browser-id".into(),
        ).unwrap()
    }

    fn extension_headers() -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            "extension-pragma",
            HeaderValue::from_static(
                r#"{"ssecurity":"c2VjcmV0","psecurity":"public-security","nonce":"123456789"}"#,
            ),
        );
        headers
    }

    #[test]
    fn takes_service_login_cookie_first_and_skips_empty_cookie_values() {
        let mut cookies = account_cookies();
        cookies.extend_from_url(
            ACCOUNT_LOGIN,
            cookie_pairs([
                ("cUserId", ""),
                ("sdkVersion", "unrelated"),
                ("pass_ua", "web"),
            ]),
        );
        cookies.extend_from_url(
            ACCOUNT_COOKIE_URLS[1],
            cookie_pairs([
                ("passToken", "stale-pass"),
                ("deviceId", "stale-device"),
                ("cUserId", "encrypted-id"),
                ("scopeSpecific", "should-not-forward"),
            ]),
        );
        assert_eq!(cookies.get("passToken"), "browser-pass");
        assert_eq!(cookies.get("cUserId"), "encrypted-id");
        assert!(cookies.get("scopeSpecific").is_empty());
        let header = cookies.request_header(cookies.get("deviceId")).unwrap();
        assert!(header.is_sensitive());
        let parts = header.to_str().unwrap();
        assert!(parts.contains("userId=123"));
        assert!(parts.contains("passToken=browser-pass"));
        assert!(parts.contains("cUserId=encrypted-id"));
        assert!(parts.contains("deviceId=browser-id"));
        assert!(parts.contains("sdkVersion=accountsdk-18.8.15"));
        assert!(!parts.contains("unrelated"));
        assert!(!parts.contains("pass_ua"));
    }

    #[test]
    fn prefers_app_device_id_over_web_browser_device_id() {
        assert_eq!(
            candidate_device_ids("wb_1234-5678", "abcdef"),
            vec!["abcdef", "wb_1234-5678"]
        );
        assert_eq!(
            candidate_device_ids("appdev1", "abcdef"),
            vec!["appdev1", "abcdef"]
        );
    }

    #[test]
    fn reports_missing_browser_credentials_before_exchange() {
        let mut cookies = AccountCookies::default();
        cookies.extend_from_url(ACCOUNT_LOGIN, cookie_pairs([("deviceId", "browser-id")]));
        assert_eq!(
            cookies.validate().unwrap_err().to_string(),
            "stage:browser err:missing_pass_token"
        );
        cookies.extend_from_url(ACCOUNT_LOGIN, cookie_pairs([("passToken", "browser-pass")]));
        assert_eq!(
            cookies.validate().unwrap_err().to_string(),
            "stage:browser err:missing_user_id"
        );
    }

    #[test]
    fn reads_security_extension_and_preserves_pass_token_for_restore() {
        let auth = session(&extension_headers());
        assert_eq!(auth.token.user_id, "123");
        assert_eq!(auth.token.device_id, "browser-id");
        assert_eq!(auth.token.pass_token, "browser-pass");
        assert_eq!(auth.token.psecurity, "public-security");
        let url = sts_request_url(&auth).unwrap();
        let query: HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(query["ticket"], "demo");
        assert_eq!(query["_userIdNeedEncrypt"], "true");
        assert_eq!(query["clientSign"], "JPV+w99LaVc32/WJ8s0S+bqMAgA=");
    }

    #[test]
    fn preserves_signed_sts_query_and_rejects_non_callback_urls() {
        let mut auth = session(&extension_headers());
        auth.location = format!("{STS_CALLBACK}?clientSign=original&_userIdNeedEncrypt=true");
        let url = sts_request_url(&auth).unwrap();
        assert_eq!(
            url.query_pairs()
                .filter(|(key, _)| key == "clientSign")
                .count(),
            1
        );
        assert_eq!(url.as_str(), auth.location);
        for hint in [
            "http://sts-hlth.io.mi.com/healthapp/sts",
            "https://sts-hlth.io.mi.com/healthapp/sts-other",
            "https://sts-hlth.io.mi.com.example/healthapp/sts",
            "https://sts-hlth.io.mi.com:444/healthapp/sts",
        ] {
            auth.location = hint.into();
            assert_eq!(
                sts_request_url(&auth).unwrap_err().reason,
                "invalid_sts_location"
            );
        }
    }

    #[test]
    fn keeps_xiaomi_codes_but_drops_server_text_and_urls() {
        let url = Url::parse(ACCOUNT_LOGIN).unwrap();
        let rejected = |body| {
            parse_service_login(
                body,
                &HeaderMap::new(),
                &account_cookies(),
                &CookieStore::default(),
                &url,
                "browser-id".into(),
            )
            .err()
            .unwrap()
            .to_string()
        };
        assert_eq!(
            rejected(
                r#"{"code":87001,"notificationUrl":"https://account.xiaomi.com/?ticket=private","description":"private"}"#
            ),
            "stage:service_login err:verification_required code:87001",
        );
        assert_eq!(
            rejected(r#"{"code":70016,"_sign":"private","description":"private"}"#),
            "stage:service_login err:credentials_required code:70016",
        );
        assert_eq!(
            rejected(r#"{"code":"90012","description":"private"}"#),
            "stage:service_login err:xiaomi_rejected code:90012",
        );
    }

    #[test]
    fn takes_sid_header_on_redirect_before_following_landing_url() {
        let mut auth = session(&extension_headers());
        let url = Url::parse(STS_CALLBACK).unwrap();
        let api_url = Url::parse(DEVICE_LIST_URL).unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            "miothealth_servicetoken",
            HeaderValue::from_static("issued"),
        );
        headers.insert("servicetoken", HeaderValue::from_static("miothealth"));
        headers.insert("cuserid", HeaderValue::from_static("encrypted-id"));
        headers.insert(LOCATION, HeaderValue::from_static("mihealth://done"));
        assert!(
            apply_sts_response(
                &mut auth,
                &mut CookieStore::default(),
                &url,
                &api_url,
                StatusCode::FOUND,
                &headers
            )
            .unwrap()
            .is_none()
        );
        assert_eq!(auth.token.service_token, "issued");
        assert_eq!(auth.token.c_user_id, "encrypted-id");
    }

    #[test]
    fn reads_domain_and_path_scoped_sts_cookies_without_using_sid_marker() {
        let mut auth = session(&extension_headers());
        let url = Url::parse(STS_CALLBACK).unwrap();
        let api_url = Url::parse(DEVICE_LIST_URL).unwrap();
        let mut headers = HeaderMap::new();
        headers.append(
            SET_COOKIE,
            HeaderValue::from_static("serviceToken=miothealth; Path=/"),
        );
        headers.append(
            SET_COOKIE,
            HeaderValue::from_static(
                "serviceToken=issued; Domain=.io.mi.com; Path=/healthapp; Secure",
            ),
        );
        headers.append(
            SET_COOKIE,
            HeaderValue::from_static(
                "cUserId=encrypted-id; Domain=.io.mi.com; Path=/app/v1; Secure",
            ),
        );
        assert!(
            apply_sts_response(
                &mut auth,
                &mut CookieStore::default(),
                &url,
                &api_url,
                StatusCode::OK,
                &headers
            )
            .unwrap()
            .is_none()
        );
        assert_eq!(auth.token.service_token, "issued");
        assert_eq!(auth.token.c_user_id, "encrypted-id");
    }

    #[test]
    fn follows_only_trusted_redirects_when_sts_has_not_issued_token() {
        let mut auth = session(&extension_headers());
        let url = Url::parse(STS_CALLBACK).unwrap();
        let api_url = Url::parse(DEVICE_LIST_URL).unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            LOCATION,
            HeaderValue::from_static("https://hlth.io.mi.com/healthapp/result"),
        );
        let mut store = CookieStore::default();
        let next = apply_sts_response(
            &mut auth,
            &mut store,
            &url,
            &api_url,
            StatusCode::FOUND,
            &headers,
        )
        .unwrap()
        .unwrap();
        assert_eq!(next.host_str(), Some("hlth.io.mi.com"));
        headers.insert(
            LOCATION,
            HeaderValue::from_static("https://other.example/?ticket=private"),
        );
        let error = apply_sts_response(
            &mut auth,
            &mut store,
            &url,
            &api_url,
            StatusCode::FOUND,
            &headers,
        )
        .unwrap_err();
        assert_eq!(
            error.to_string(),
            "stage:sts err:unsupported_redirect status:302"
        );
    }

    #[test]
    fn keeps_the_token_when_encrypted_user_id_arrives_on_next_hop() {
        let mut auth = session(&extension_headers());
        let url = Url::parse(STS_CALLBACK).unwrap();
        let api_url = Url::parse(DEVICE_LIST_URL).unwrap();
        let mut store = CookieStore::default();
        let mut headers = HeaderMap::new();
        headers.insert(
            "miothealth_servicetoken",
            HeaderValue::from_static("issued"),
        );
        headers.insert(
            LOCATION,
            HeaderValue::from_static("https://hlth.io.mi.com/healthapp/result"),
        );
        let next = apply_sts_response(
            &mut auth,
            &mut store,
            &url,
            &api_url,
            StatusCode::FOUND,
            &headers,
        )
        .unwrap()
        .unwrap();

        let mut headers = HeaderMap::new();
        headers.insert("cuserid", HeaderValue::from_static("encrypted-id"));
        assert!(
            apply_sts_response(
                &mut auth,
                &mut store,
                &next,
                &api_url,
                StatusCode::OK,
                &headers
            )
            .unwrap()
            .is_none()
        );
        assert_eq!(auth.token.service_token, "issued");
        assert_eq!(auth.token.c_user_id, "encrypted-id");
    }
}
