use axum::extract::{FromRequest, FromRequestParts, Request};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use chrono::{Duration as ChronoDuration, NaiveDateTime, Timelike, Utc};
use hmac::{Hmac, Mac};
use rand::Rng;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::models::{iso, CommentReplyRow, Game, GamePlayerWithUser, Order, Package, User, UserSession, VipPackage};

pub const LEGACY_RESPONSE_KEY: &[u8] = b"kj9T6NgLyGz0ehs6";
pub const COMMENT_KEY: &[u8] = b"GybSD2Dxmhxk3IPC";

// The community server grants every account full VIP and free shop/minigame
// unlocks. Keep the same values everywhere the APK reads VIP or wallet state.
pub const FREE_VIP_LEVEL: i32 = 4;
pub const FREE_VIP_DAYS: i64 = 36_500;
pub const FREE_BALANCE: f64 = 999_999_999.0;

pub fn free_vip_expire_at() -> NaiveDateTime {
    Utc::now().naive_utc() + ChronoDuration::days(FREE_VIP_DAYS)
}

pub fn free_vip_expire_date() -> String {
    format_vip_expire_date(&free_vip_expire_at())
}
const ROOM_TOKEN_ISSUER: &str = "projeto-master";
const ROOM_TOKEN_AUDIENCE: &str = "multiplayer-room";
const ROOM_TOKEN_PURPOSE: &str = "room-auth";

pub type JsonMap = Map<String, Value>;

// ---------------------------------------------------------------------------
// JavaScript-like coercion helpers (the legacy contracts depend on these).
// ---------------------------------------------------------------------------

pub fn js_number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(b) => if *b { 1.0 } else { 0.0 },
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else if t == "Infinity" || t == "+Infinity" {
                f64::INFINITY
            } else if t == "-Infinity" {
                f64::NEG_INFINITY
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Value::Array(arr) => {
            if arr.is_empty() {
                0.0
            } else if arr.len() == 1 {
                js_number(&arr[0])
            } else {
                f64::NAN
            }
        }
        Value::Object(_) => f64::NAN,
    }
}

pub fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::Bool(b) => if *b { "true".into() } else { "false".into() },
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else {
                js_number_to_string(n.as_f64().unwrap_or(0.0))
            }
        }
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr.iter().map(js_string).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

pub fn js_num_to_string(v: f64) -> String {
    if v.is_nan() {
        "NaN".into()
    } else if v.is_infinite() {
        if v > 0.0 { "Infinity".into() } else { "-Infinity".into() }
    } else if v == 0.0 {
        "0".into()
    } else if v.fract() == 0.0 && v.abs() < 1e21 {
        format!("{}", v as i64)
    } else {
        let s = format!("{}", v);
        s
    }
}

// JS Number.prototype.toString used in template literals/strings.
pub fn js_number_to_string(v: f64) -> String { js_num_to_string(v) }

pub fn js_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// JS `value || fallback` returning the original Value if truthy.
pub fn js_or<'a>(value: Option<&'a Value>, fallback: Value) -> Value {
    match value {
        Some(v) if js_truthy(v) => v.clone(),
        _ => fallback,
    }
}

pub fn js_number_or(value: Option<&Value>, fallback: f64) -> f64 {
    match value {
        Some(v) => {
            let n = js_number(v);
            if n.is_finite() { n } else { fallback }
        }
        None => fallback,
    }
}

pub fn js_parse_int(value: &Value) -> Option<f64> {
    let s = match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => return n.as_f64(),
        other => {
            let n = js_number(other);
            if n.is_finite() { return Some(n.trunc()); } else { return None; }
        }
    };
    let trimmed = s.trim_start();
    let mut chars = trimmed.chars().peekable();
    let mut sign = 1.0;
    if let Some(&c) = chars.peek() {
        if c == '-' || c == '+' {
            if c == '-' { sign = -1.0; }
            chars.next();
        }
    }
    let mut digits = String::new();
    while let Some(&c) = chars.peek() {
        if c.is_ascii_digit() { digits.push(c); chars.next(); } else { break; }
    }
    if digits.is_empty() { return None; }
    digits.parse::<f64>().ok().map(|v| v * sign)
}

pub fn text_of(obj: &Map<String, Value>, keys: &[&str]) -> String {
    for k in keys {
        if let Some(v) = obj.get(*k) {
            if !v.is_null() {
                let s = js_string(v);
                if !s.is_empty() {
                    return s;
                }
            }
        }
    }
    String::new()
}

pub fn text_or(obj: &Map<String, Value>, keys: &[&str], fallback: &str) -> String {
    let t = text_of(obj, keys);
    if t.is_empty() { fallback.to_string() } else { t }
}

pub fn numeric_of(obj: &Map<String, Value>, keys: &[&str]) -> f64 {
    for k in keys {
        if let Some(v) = obj.get(*k) {
            let n = js_number(v);
            if !n.is_nan() {
                return n;
            }
        }
    }
    0.0
}

pub fn numeric_or(obj: &Map<String, Value>, keys: &[&str], fallback: f64) -> f64 {
    for k in keys {
        if let Some(v) = obj.get(*k) {
            let n = js_number(v);
            if !n.is_nan() {
                return n;
            }
        }
    }
    fallback
}

pub fn first_nonempty<'a>(values: &[&'a str]) -> &'a str {
    for v in values {
        if !v.is_empty() {
            return v;
        }
    }
    ""
}

pub fn first_str_value(values: &[Option<String>]) -> String {
    for v in values {
        if let Some(s) = v {
            if !s.is_empty() {
                return s.clone();
            }
        }
    }
    String::new()
}

// ---------------------------------------------------------------------------
// Request parsing helpers
// ---------------------------------------------------------------------------

pub fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

pub fn parse_request_value(headers: &HeaderMap, bytes: &[u8]) -> Value {
    if bytes.is_empty() {
        return Value::Object(Map::new());
    }
    let ct = header_str(headers, "content-type").unwrap_or("").to_ascii_lowercase();
    if ct.contains("application/x-www-form-urlencoded") {
        if let Ok(map) = serde_urlencoded::from_bytes::<Vec<(String, String)>>(bytes) {
            let mut obj = Map::new();
            for (k, v) in map {
                obj.insert(k, Value::String(v));
            }
            return Value::Object(obj);
        }
        return Value::Object(Map::new());
    }
    match serde_json::from_slice::<Value>(bytes) {
        Ok(v) => v,
        Err(_) => Value::String(String::from_utf8_lossy(bytes).to_string()),
    }
}

pub fn body_object(headers: &HeaderMap, bytes: &[u8]) -> Map<String, Value> {
    match parse_request_value(headers, bytes) {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

pub fn query_object(q: &std::collections::HashMap<String, String>) -> Map<String, Value> {
    let mut obj = Map::new();
    for (k, v) in q {
        obj.insert(k.clone(), Value::String(v.clone()));
    }
    obj
}

pub struct ParsedBody(pub Map<String, Value>);

impl<S: Send + Sync> FromRequest<S> for ParsedBody {
    type Rejection = Response;
    async fn from_request(req: Request, _state: &S) -> Result<Self, Self::Rejection> {
        let headers = req.headers().clone();
        let bytes = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024)
            .await
            .map_err(|_| json_response(400, error_body("Invalid request body", 400)))?;
        Ok(ParsedBody(body_object(&headers, &bytes)))
    }
}

pub struct ParsedQuery(pub Map<String, Value>);

impl<S: Send + Sync> FromRequestParts<S> for ParsedQuery {
    type Rejection = Response;
    async fn from_request_parts(parts: &mut axum::http::request::Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let mut obj = Map::new();
        if let Some(q) = parts.uri.query() {
            if let Ok(pairs) = serde_urlencoded::from_str::<Vec<(String, String)>>(q) {
                for (k, v) in pairs {
                    obj.insert(k, Value::String(v));
                }
            }
        }
        Ok(ParsedQuery(obj))
    }
}

pub struct ParsedValue(pub Value);

impl<S: Send + Sync> FromRequest<S> for ParsedValue {
    type Rejection = Response;
    async fn from_request(req: Request, _state: &S) -> Result<Self, Self::Rejection> {
        let headers = req.headers().clone();
        let bytes = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024)
            .await
            .map_err(|_| json_response(400, error_body("Invalid request body", 400)))?;
        Ok(ParsedValue(parse_request_value(&headers, &bytes)))
    }
}

pub fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn parse_cookies(cookie_header: &str) -> std::collections::HashMap<String, String> {
    let mut cookies = std::collections::HashMap::new();
    for part in cookie_header.split(';') {
        let trimmed = part.trim();
        if let Some((raw_name, raw_value)) = trimmed.split_once('=') {
            let name = raw_name.trim();
            if name.is_empty() || raw_value.is_empty() {
                continue;
            }
            cookies.insert(name.to_string(), percent_decode(raw_value));
        }
    }
    cookies
}

fn param_string(value: &Value) -> Option<String> {
    match value {
        Value::Null | Value::Array(_) | Value::Object(_) => None,
        Value::String(s) => if s.is_empty() { None } else { Some(s.clone()) },
        Value::Number(n) => Some(js_number_to_string(n.as_f64().unwrap_or(0.0))),
        Value::Bool(b) => Some(if *b { "true".into() } else { "false".into() }),
    }
}

#[derive(Clone, Debug, Default)]
pub struct SessionCredentials {
    pub mcbox_key: Option<String>,
    pub token: Option<String>,
}

pub fn extract_session_credentials(
    headers: &HeaderMap,
    body: &Map<String, Value>,
    query: &Map<String, Value>,
) -> SessionCredentials {
    let explicit_mcbox = header_str(headers, "mcboxkey")
        .filter(|s| !s.is_empty())
        .or_else(|| header_str(headers, "mcbox_key").filter(|s| !s.is_empty()))
        .map(|s| s.to_string());
    let cookie_mcbox = header_str(headers, "cookie")
        .and_then(|c| parse_cookies(c).get("mcboxkey").cloned())
        .filter(|s| !s.is_empty());
    let body_mcbox = body.get("mcboxkey").and_then(param_string)
        .or_else(|| body.get("mcbox_key").and_then(param_string));
    let query_mcbox = query.get("mcboxkey").and_then(param_string)
        .or_else(|| query.get("mcbox_key").and_then(param_string));

    let auth_token = header_str(headers, "authorization").map(|a| {
        let lower = a.to_ascii_lowercase();
        if lower.starts_with("bearer") {
            let rest = &a[6..];
            let trimmed = rest.trim_start();
            if rest.len() > 6 && trimmed.len() != rest.len() { trimmed.to_string() } else { rest.to_string() }
        } else {
            a.to_string()
        }
    }).filter(|s| !s.is_empty());
    let body_token = body.get("token").and_then(param_string)
        .or_else(|| body.get("access_token").and_then(param_string));
    let query_token = query.get("token").and_then(param_string)
        .or_else(|| query.get("access_token").and_then(param_string));

    SessionCredentials {
        mcbox_key: explicit_mcbox.or(cookie_mcbox).or(body_mcbox).or(query_mcbox),
        token: auth_token.or(body_token).or(query_token),
    }
}

// ---------------------------------------------------------------------------
// Legacy response helpers
// ---------------------------------------------------------------------------

pub fn json_response(status: u16, payload: Value) -> Response {
    let code = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    (code, axum::Json(payload)).into_response()
}

pub fn ok_response(payload: Value) -> Response {
    json_response(200, payload)
}

pub fn success_response(data: Value) -> Value {
    json!({ "code": 200, "msg": "success", "data": data })
}

pub fn error_body(message: &str, code: i64) -> Value {
    json!({ "code": code, "msg": message, "data": null })
}

pub fn should_encrypt_legacy_response(headers: &HeaderMap) -> bool {
    header_str(headers, "user-agent")
        .map(|ua| ua.to_ascii_lowercase().contains("okhttp/3.2.0"))
        .unwrap_or(false)
}

pub fn encrypt_legacy_payload(payload: &Value) -> String {
    let plain = serde_json::to_vec(payload).unwrap_or_default();
    let mut encrypted = plain.clone();
    let mut key_index = 0usize;
    for i in (0..plain.len()).rev() {
        encrypted[i] = plain[i] ^ LEGACY_RESPONSE_KEY[key_index];
        key_index = (key_index + 1) % LEGACY_RESPONSE_KEY.len();
    }
    base64::engine::general_purpose::STANDARD.encode(encrypted)
}

pub fn send_legacy_response(headers: &HeaderMap, payload: &Value) -> Response {
    if !should_encrypt_legacy_response(headers) {
        return ok_response(payload.clone());
    }
    let body = encrypt_legacy_payload(payload);
    let mut resp = (StatusCode::OK, body).into_response();
    resp.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("text/plain; charset=utf-8"));
    resp
}

pub fn add_set_cookie(resp: &mut Response, cookie: &str) {
    if let Ok(value) = HeaderValue::from_str(cookie) {
        resp.headers_mut().append(header::SET_COOKIE, value);
    }
}

pub fn clear_mcbox_cookie(secure: bool) -> String {
    let mut c = "mcboxkey=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax".to_string();
    if secure { c.push_str("; Secure"); }
    c
}

pub fn mcbox_cookie(token: &str, max_age_secs: i64, secure: bool) -> String {
    let mut c = format!("mcboxkey={}; Max-Age={}; Path=/; HttpOnly; SameSite=Lax", token, max_age_secs);
    if secure { c.push_str("; Secure"); }
    c
}

// ---------------------------------------------------------------------------
// Tokens and IDs
// ---------------------------------------------------------------------------

pub fn to_base36(mut n: u64) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 { return "0".into(); }
    let mut out = Vec::new();
    while n > 0 {
        out.push(DIGITS[(n % 36) as usize] as char);
        n /= 36;
    }
    out.iter().rev().collect()
}

pub fn random_from(alphabet: &[u8], len: usize) -> String {
    let mut rng = rand::thread_rng();
    (0..len).map(|_| alphabet[rng.gen_range(0..alphabet.len())] as char).collect()
}

pub fn now_millis() -> i64 {
    Utc::now().timestamp_millis()
}

pub fn generate_token() -> String {
    random_from(b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 64)
}

pub fn generate_uid() -> String {
    format!("{}{}", to_base36(now_millis().max(0) as u64), random_from(b"abcdefghijklmnopqrstuvwxyz0123456789", 7))
}

pub fn generate_mcbox_key() -> String {
    format!("{}{}", random_from(b"abcdefghijklmnopqrstuvwxyz0123456789", 16), now_millis())
}

pub fn generate_order_id() -> String {
    format!("ORD{}{}", now_millis(), random_from(b"abcdefghijklmnopqrstuvwxyz0123456789", 8).to_uppercase())
}

pub fn generate_game_id() -> String {
    format!("GAME{}{}", to_base36(now_millis().max(0) as u64), random_from(b"abcdefghijklmnopqrstuvwxyz0123456789", 6)).to_uppercase()
}

pub fn is_token_expired(expires_at: &Option<NaiveDateTime>) -> bool {
    match expires_at {
        None => false,
        Some(v) => Utc::now().naive_utc() > *v,
    }
}

pub fn legacy_numeric_id(value: &str) -> i64 {
    // value.match(/\d+/g)?.join('')
    let mut digits = String::new();
    let mut current = String::new();
    for ch in value.chars() {
        if ch.is_ascii_digit() {
            current.push(ch);
        } else if !current.is_empty() {
            digits.push_str(&current);
            current.clear();
        }
    }
    if !current.is_empty() { digits.push_str(&current); }
    if !digits.is_empty() {
        let sliced: String = digits.chars().take(9).collect();
        if let Ok(parsed) = sliced.parse::<i64>() {
            if parsed > 0 { return parsed; }
        }
    }
    let hash = fnv1a_utf16(value);
    ((hash % 999_999_999) + 1) as i64
}

pub fn fnv1a_utf16(value: &str) -> u32 {
    let mut hash: u32 = 2166136261;
    for unit in value.encode_utf16() {
        hash ^= unit as u32;
        hash = hash.wrapping_mul(16777619);
    }
    hash
}

pub fn stable_legacy_user_id(uid: &str) -> i64 {
    ((fnv1a_utf16(uid) % 999_999_999) + 1) as i64
}

pub fn legacy_user_id_for_user(user: &User) -> i64 {
    let key = {
        if !user.uid.is_empty() { user.uid.clone() }
        else if !user.id.is_empty() { user.id.clone() }
        else if let Some(n) = &user.nickname { if !n.is_empty() { n.clone() } else { "googleUser".into() } }
        else { "googleUser".into() }
    };
    stable_legacy_user_id(&key)
}

pub fn legacy_user_id_from_value(value: &Value) -> i64 {
    let numeric = js_number(value);
    if numeric.is_finite() && numeric > 0.0 {
        return numeric.floor() as i64;
    }
    let fallback = if js_truthy(value) { js_string(value) } else { "anonymous".into() };
    stable_legacy_user_id(&fallback)
}

pub fn legacy_user_id_str(value: &str) -> i64 {
    legacy_user_id_from_value(&Value::String(value.to_string()))
}

// ---------------------------------------------------------------------------
// Legacy user / auth response builders
// ---------------------------------------------------------------------------

pub fn format_user_simple(user: &User) -> Value {
    let vip_level = FREE_VIP_LEVEL;
    let vip_expire_date = free_vip_expire_date();
    let sex = user.sex.unwrap_or(0);
    let nickname = user.nickname.clone().filter(|n| !n.is_empty()).unwrap_or_else(|| "googleUser".into());
    let uid_key = if !user.uid.is_empty() { user.uid.clone() }
        else if !user.id.is_empty() { user.id.clone() }
        else { nickname.clone() };
    let legacy_id = stable_legacy_user_id(&uid_key);
    let create_time = user.created_at.and_utc().timestamp();

    json!({
        "userId": legacy_id,
        "yyuid": user.uid,
        "onlineNickName": nickname,
        "avatarUrl": user.avatar_url.clone().unwrap_or_default(),
        "nickName": nickname,
        "userFaceType": "",
        "yy": "",
        "qq": "",
        "qqId": "",
        "signature": "",
        "userAuth": "",
        "faceTimeTip": "",
        "nickNameTimeTip": "",
        "facebookName": "",
        "facebookId": "",
        "twitterName": "",
        "twitterId": "",
        "vipIsExpire": false,
        "vipLevel": vip_level,
        "vipType": 1,
        "vipExpireDate": vip_expire_date,
        "authed": true,
        "status": 0,
        "thirdType": 0,
        "sex": sex,
        "birthday": 0,
        "createTime": create_time,
        "contributedCount": 0,
        "expireDay": FREE_VIP_DAYS,
        "lastLoginDeviceId": 0,
        "lastUpdateFaceTime": 0,
        "lastUpdateNickNameTime": 0,
        "updateFace": false,
        "updateNickName": false,
        "userAuthStatus": 0
    })
}

pub fn build_box_user_info_response(user: &User, session: Option<&UserSession>, register_coupons_reware: i64) -> Value {
    let token = session.and_then(|s| s.mcbox_key.clone()).unwrap_or_default();
    json!({
        "code": 200,
        "msg": "success",
        "result": {
            "userSimple": format_user_simple(user),
            "token": token,
            "registerCouponsReware": register_coupons_reware
        }
    })
}

fn env_num(name: &str) -> Option<f64> {
    std::env::var(name).ok().and_then(|v| v.trim().parse::<f64>().ok())
}

pub fn build_login_online_response(user: &User, session: &UserSession) -> Value {
    let simple = format_user_simple(user);
    let uid = simple.get("userId").cloned().unwrap_or(json!(0));
    let token = first_str_value(&[session.token.clone(), session.mcbox_key.clone()]);
    let imtoken = first_str_value(&[session.im_token.clone(), session.mcbox_key.clone()]);
    let host = std::env::var("GAME_SERVER_HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let port = env_num("GAME_SERVER_PORT")
        .or_else(|| env_num("POMELO_PORT"))
        .or_else(|| env_num("PORT"))
        .unwrap_or(3000.0) as i64;
    json!({
        "code": 200,
        "uid": uid,
        "token": token,
        "imtoken": imtoken,
        "activate": 1,
        "gameservers": [ { "ip": host, "port": port } ]
    })
}

pub fn build_im_token_info_response(user: &User, session: &UserSession) -> Value {
    let token = first_str_value(&[session.im_token.clone(), session.mcbox_key.clone()]);
    let simple = format_user_simple(user);
    json!({
        "code": 200,
        "msg": "success",
        "result": {
            "pushToken": {
                "code": 200,
                "token": token,
                "userId": simple.get("userId").cloned().unwrap_or(json!(0))
            }
        }
    })
}

pub fn build_anonymous_im_token_info_response(user_id: &Value, token: &str) -> Value {
    json!({
        "code": 200,
        "msg": "success",
        "result": {
            "pushToken": {
                "code": 200,
                "token": token,
                "userId": legacy_user_id_from_value(user_id)
            }
        }
    })
}

// ---------------------------------------------------------------------------
// Legacy friend response builders
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct MappedFriend {
    pub legacy_user_id: i64,
    pub nickname: Option<String>,
    pub avatar_url: Option<String>,
    pub vip_level: i32,
    pub status: String,
    pub online_status: String,
}

pub fn mapped_friend_to_legacy(f: &MappedFriend) -> Value {
    let nickname = f.nickname.clone().filter(|n| !n.is_empty()).unwrap_or_else(|| "Projeto Master".into());
    json!({
        "userId": f.legacy_user_id,
        "onlineNickName": nickname,
        "avatarUrl": f.avatar_url.clone().unwrap_or_default(),
        "sex": 0,
        "status": if f.status.is_empty() { "none".to_string() } else { f.status.clone() },
        "onlineStatus": if f.online_status.is_empty() { "offline".to_string() } else { f.online_status.clone() },
        "lastLoginTime": "",
        "_version_": now_millis(),
        "vipLevel": f.vip_level,
        "game": null
    })
}

pub fn build_legacy_friend_list_mapped(friends: &[MappedFriend]) -> Value {
    json!({
        "code": 200,
        "msg": "success",
        "data": friends.iter().map(mapped_friend_to_legacy).collect::<Vec<_>>()
    })
}

/// Mirrors JS toLegacyFriend applied to a raw Prisma user object.
pub fn raw_user_to_legacy_friend(user: &Value) -> Value {
    let uid_val = user.get("uid").cloned().unwrap_or(Value::Null);
    let uid_string = js_string(&uid_val);
    let user_id_num = if !uid_string.is_empty() {
        let n = js_number(&Value::String(uid_string));
        if n.is_finite() { json!(n) } else { Value::Null }
    } else { json!(0) };
    let online_nick = {
        let a = user.get("onlineNickName").and_then(|v| if js_truthy(v) { Some(js_string(v)) } else { None });
        let b = user.get("nickname").and_then(|v| if js_truthy(v) { Some(js_string(v)) } else { None });
        a.or(b).unwrap_or_else(|| "Projeto Master".into())
    };
    let avatar = {
        let a = user.get("avatarUrl").and_then(|v| if js_truthy(v) { Some(js_string(v)) } else { None });
        let b = user.get("avatar_url").and_then(|v| if js_truthy(v) { Some(js_string(v)) } else { None });
        a.or(b).unwrap_or_default()
    };
    let sex_num = user.get("sex").map(|v| { let n = js_number(v); if n.is_finite() { n } else { 0.0 } }).unwrap_or(0.0);
    let status = user.get("status").and_then(|v| if js_truthy(v) { Some(js_string(v)) } else { None }).unwrap_or_else(|| "none".into());
    let online = user.get("onlineStatus").and_then(|v| if js_truthy(v) { Some(js_string(v)) } else { None }).unwrap_or_else(|| "offline".into());
    let vip = user.get("vipLevel").map(|v| { let n = js_number(v); if n.is_finite() { n } else { 0.0 } }).unwrap_or(0.0);
    json!({
        "userId": user_id_num,
        "onlineNickName": online_nick,
        "avatarUrl": avatar,
        "sex": sex_num,
        "status": status,
        "onlineStatus": online,
        "lastLoginTime": "",
        "_version_": now_millis(),
        "vipLevel": vip,
        "game": null
    })
}

pub fn build_legacy_search_friend_response_raw(users: &[Value], start: f64) -> Value {
    let docs: Vec<Value> = users.iter().map(raw_user_to_legacy_friend).collect();
    let start_val = if start.is_finite() { start } else { 0.0 };
    json!({
        "code": 200,
        "msg": "success",
        "data": {
            "docs": docs,
            "numFound": docs.len(),
            "start": start_val
        }
    })
}

pub fn build_legacy_search_friend_response_mapped(friends: &[MappedFriend], start: f64) -> Value {
    let docs: Vec<Value> = friends.iter().map(mapped_friend_to_legacy).collect();
    json!({
        "code": 200,
        "msg": "success",
        "data": { "docs": docs, "numFound": docs.len(), "start": if start.is_finite() { start } else { 0.0 } }
    })
}

pub fn build_legacy_friend_action_response() -> Value {
    json!({ "code": 200, "msg": "success", "data": "success" })
}

// ---------------------------------------------------------------------------
// Legacy game response builders
// ---------------------------------------------------------------------------

pub fn env_nonempty(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

pub fn resolve_room_host(remote_address: &str, room_host_override: Option<&str>, fallback_host: &str) -> String {
    if let Some(configured) = room_host_override {
        let c = configured.trim();
        if !c.is_empty() { return c.to_string(); }
    }
    let peer = remote_address.trim();
    let peer = peer.strip_prefix("::ffff:").unwrap_or(peer);
    if is_ipv4(peer) { peer.to_string() } else { fallback_host.to_string() }
}

pub fn is_ipv4(value: &str) -> bool {
    let parts: Vec<&str> = value.split('.').collect();
    if parts.len() != 4 { return false; }
    for p in parts {
        if p.is_empty() || p.len() > 3 || !p.chars().all(|c| c.is_ascii_digit()) { return false; }
        if p.parse::<u16>().map(|n| n > 255).unwrap_or(true) { return false; }
    }
    true
}

pub fn legacy_public_game_id(game: &Game) -> i64 {
    if let Some(id) = game.legacy_game_id {
        if id > 0 { return id as i64; }
    }
    let key = first_str_value(&[
        Some(game.game_id.clone()),
        Some(game.id.clone()),
        Some(game.name.clone()),
        Some("1".into()),
    ]);
    legacy_numeric_id(&key)
}

fn legacy_host(game: &Game) -> String {
    let configured = env_nonempty("GAME_ROOM_HOST")
        .or_else(|| env_nonempty("GAME_SERVER_HOST"))
        .unwrap_or_else(|| "127.0.0.1".into());
    let stored = game.ip.clone().unwrap_or_default();
    let stored = stored.trim();
    if stored.is_empty() || stored == "127.0.0.1" || stored == "localhost" || stored == "::1" {
        configured
    } else {
        stored.to_string()
    }
}

fn number_or_default(value: Option<f64>, fallback: f64) -> f64 {
    match value {
        Some(v) if v.is_finite() && v > 0.0 => v,
        _ => fallback,
    }
}

fn legacy_port(game: &Game) -> i64 {
    let room_port = env_nonempty("GAME_ROOM_PORT").and_then(|v| v.parse::<f64>().ok());
    let raw = game.port.map(|p| p as f64).filter(|p| *p != 0.0 && p.is_finite())
        .or(room_port);
    number_or_default(raw, 19132.0) as i64
}

fn legacy_game_version(game: &Game, requested: &str) -> String {
    if let Some(v) = &game.game_ver {
        if !v.is_empty() { return v.clone(); }
    }
    if !requested.is_empty() { return requested.to_string(); }
    String::new()
}

fn legacy_mode(game_mode: &Option<String>) -> i64 {
    match game_mode {
        Some(s) => {
            let n = js_number(&Value::String(s.clone()));
            if n.is_finite() && n > 0.0 { n.trunc() as i64 } else { 1 }
        }
        None => 1,
    }
}

fn legacy_locked_state(game: &Game) -> i64 {
    if game.locked == 0 || game.locked == 1 {
        game.locked as i64
    } else if game.password.as_ref().map(|p| !p.is_empty()).unwrap_or(false) {
        1
    } else {
        0
    }
}

fn legacy_creator_id(game: &Game, creator: Option<&User>) -> i64 {
    let key = if let Some(c) = creator {
        if !c.uid.is_empty() { c.uid.clone() }
        else if !game.creator_id.is_empty() { game.creator_id.clone() }
        else if !c.id.is_empty() { c.id.clone() }
        else { "1".into() }
    } else if !game.creator_id.is_empty() { game.creator_id.clone() } else { "1".into() };
    legacy_numeric_id(&key)
}

fn build_legacy_server_info(game: &Game, creator: Option<&User>, requested_ver: &str) -> Value {
    let id = legacy_public_game_id(game);
    let creator_id = legacy_creator_id(game, creator);
    let host = legacy_host(game);
    let port = legacy_port(game);
    let author = creator.and_then(|c| c.nickname.clone()).unwrap_or_default();
    let description = first_str_value(&[game.game_map.clone(), game.game_mode.clone()]);
    json!({
        "id": id,
        "boxId": creator_id,
        "name": if game.name.is_empty() { "Minecraft Server".to_string() } else { game.name.clone() },
        "score": 0,
        "maxPlayerCnt": number_or_default(Some(game.max_players as f64), 10.0),
        "host": host,
        "port": port,
        "gameVer": legacy_game_version(game, requested_ver),
        "onlineTime": "",
        "qq": "",
        "authType": if game.password.as_ref().map(|p| !p.is_empty()).unwrap_or(false) { 1 } else { 0 },
        "oneKeyJoin": 1,
        "showIpPort": 1,
        "autoActive": 1,
        "author": author,
        "contract": "",
        "status": if game.status == "finished" { 0 } else { 1 },
        "description": description,
        "updateAt": iso(&game.created_at),
        "snapshots": [],
        "tagIds": []
    })
}

pub fn build_legacy_game_info(game: &Game, creator: Option<&User>, requested_ver: &str) -> Value {
    let id = legacy_public_game_id(game);
    let creator_id = legacy_creator_id(game, creator);
    let host = legacy_host(game);
    let port = legacy_port(game);
    let mode = legacy_mode(&game.game_mode);
    let cur_players = if game.current_players >= 0 { game.current_players } else { 0 };
    let description = first_str_value(&[game.game_map.clone(), game.game_mode.clone()]);
    let creator_name = creator.and_then(|c| c.nickname.clone()).unwrap_or_default();
    let creator_icon = creator.and_then(|c| c.avatar_url.clone()).unwrap_or_default();
    let version = legacy_game_version(game, requested_ver);
    let udp_ip = first_str_value(&[game.udp_ip.clone(), Some(host.clone())]);
    let udp_port_raw = game.udp_port.map(|p| p as f64).filter(|p| *p > 0.0 && p.is_finite()).or(Some(port as f64));
    let udp_port = number_or_default(udp_port_raw, port as f64) as i64;
    let reported = if game.reported_times >= 0 { game.reported_times.to_string() } else { "0".into() };
    let server_key = if !game.game_id.is_empty() { game.game_id.clone() } else { id.to_string() };
    json!({
        "id": id,
        "gameId": id,
        "active": game.status != "finished",
        "createdAt": iso(&game.created_at),
        "creatorIcon": creator_icon,
        "creatorId": creator_id,
        "creatorName": creator_name,
        "curPlayers": cur_players,
        "description": description,
        "errcnt": if game.errcnt >= 0 { game.errcnt } else { 0 },
        "gameMap": game.game_map.clone().unwrap_or_default(),
        "gameMode": mode,
        "gameVer": version,
        "ip": host,
        "like": 0,
        "likeRank": "",
        "locked": legacy_locked_state(game),
        "mapCodeName": "",
        "mapSize": "",
        "mapTypeName": "",
        "matchVer": version,
        "maxPlayers": number_or_default(Some(game.max_players as f64), 10.0),
        "name": if game.name.is_empty() { "Minecraft Server".to_string() } else { game.name.clone() },
        "newGameMode": if mode > 8 { 7 } else { mode },
        "newGameModeV2": mode,
        "nickName": creator_name,
        "password": game.password.clone().unwrap_or_default(),
        "ping": -1,
        "port": port,
        "reportedTimes": reported,
        "serverKey": server_key,
        "showGameState": true,
        "showTimeout": false,
        "udpIp": udp_ip,
        "udpPort": udp_port,
        "ups": -1,
        "vipIsExpire": true,
        "vipLevel": 0
    })
}

pub fn build_legacy_game_list_response(games: &[crate::models::GameWithCreator], requested_ver: &str) -> Value {
    let servers: Vec<Value> = games.iter()
        .map(|g| build_legacy_server_info(&g.game, g.creator.as_ref(), requested_ver))
        .collect();
    let infos: Vec<Value> = games.iter()
        .map(|g| build_legacy_game_info(&g.game, g.creator.as_ref(), requested_ver))
        .collect();
    json!({
        "code": 200,
        "desc": "success",
        "auth": 1,
        "servers": servers,
        "games": infos
    })
}

pub fn build_legacy_join_room_response(
    code: i64, desc: &str, available: bool, online: bool, deny: bool, full: bool, matched: bool,
) -> Value {
    json!({
        "code": code,
        "desc": desc,
        "available": available,
        "online": online,
        "deny": deny,
        "full": full,
        "match": matched
    })
}

pub fn build_legacy_online_resources_response() -> Value {
    json!({ "code": 200, "msg": "success", "result": { "ApiOnlineResources": [] } })
}

// ---------------------------------------------------------------------------
// Legacy payment response builders
// ---------------------------------------------------------------------------

pub fn stable_legacy_payment_id(value: &str) -> i64 { legacy_numeric_id(value) }

pub fn to_legacy_package(item: &Package) -> Value {
    let key = first_str_value(&[item.props_id.clone(), Some(item.id.clone()), Some(item.name.clone()), Some("package".into())]);
    let id = stable_legacy_payment_id(&key);
    let price_int = (item.price * 100.0).round() as i64;
    json!({
        "id": id,
        "category": 1,
        "name": item.name,
        "description": item.description.clone().unwrap_or_default(),
        "discount": 1,
        "expireTime": 0,
        "feeType": 1,
        "googleId": "",
        "googleName": item.name,
        "googlePrice": js_num_to_string(item.price),
        "googleStatus": "",
        "hebiPrice": price_int,
        "icon": "",
        "recommend": 0,
        "vipType": 0
    })
}

pub fn to_legacy_vip_package(item: &VipPackage) -> Value {
    let key = first_str_value(&[Some(item.id.clone()), Some(item.name.clone()), Some("vip-package".into())]);
    let id = stable_legacy_payment_id(&key);
    json!({
        "id": id,
        "category": 2,
        "name": item.name,
        "description": item.benefits.clone().unwrap_or_default(),
        "discount": 1,
        "expireTime": (item.duration as i64) * 24 * 60 * 60 * 1000,
        "feeType": 1,
        "googleId": "",
        "googleName": item.name,
        "googlePrice": js_num_to_string(item.price),
        "googleStatus": "",
        "guidePrice": item.price.round() as i64,
        "hebiPrice": item.price.round() as i64,
        "icon": "",
        "recommend": 0,
        "vipLevel": 1,
        "vipType": 1
    })
}

fn order_status_numeric(status: &str) -> i64 {
    match status {
        "completed" => 1,
        "failed" => 2,
        "refunded" => 3,
        _ => 0,
    }
}

pub fn to_legacy_order(order: &Order) -> Value {
    let product = first_str_value(&[order.props_id.clone(), order.package_id.clone(), Some(order.order_type.clone())]);
    json!({
        "channelName": order.currency,
        "hebiPrice": (order.price * 100.0).round() as i64,
        "orderId": order.order_id,
        "orderTime": iso(&order.created_at),
        "product": product,
        "status": order_status_numeric(&order.status),
        "rawStatus": order.status
    })
}

pub fn to_legacy_wallet_record(order: &Order) -> Value {
    let business_key = first_str_value(&[Some(order.order_type.clone()), Some(order.order_id.clone()), Some("order".into())]);
    let product_name = first_str_value(&[order.props_id.clone(), order.package_id.clone(), Some(order.order_type.clone())]);
    let status_num = order_status_numeric(&order.status);
    json!({
        "amount": order.price,
        "businessId": stable_legacy_payment_id(&business_key),
        "businessOrderId": order.order_id,
        "channelId": order.currency,
        "channelName": order.currency,
        "currency": 0,
        "mark": order.status,
        "orderTime": order.created_at.and_utc().timestamp_millis(),
        "productName": product_name,
        "status": status_num,
        "statusDesc": order.status,
        "uid": order.user_id
    })
}

pub fn to_legacy_order_history(orders: &[Order]) -> Value {
    json!({
        "list": orders.iter().map(to_legacy_wallet_record).collect::<Vec<_>>(),
        "total": orders.len()
    })
}

// ---------------------------------------------------------------------------
// Legacy comment AES helpers
// ---------------------------------------------------------------------------

fn comment_key_bytes() -> [u8; 16] {
    let mut key = [0u8; 16];
    let src = COMMENT_KEY;
    for i in 0..16 {
        key[i] = if i < src.len() { src[i] } else { b'0' };
    }
    key
}

pub fn decrypt_legacy_comment_body(value: &str) -> Option<Value> {
    use cbc::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
    if value.is_empty() { return None; }
    let bytes = hex::decode(value).ok()?;
    let key = comment_key_bytes();
    type Dec = cbc::Decryptor<aes::Aes128>;
    let dec = Dec::new(&key.into(), &key.into());
    let plain = dec.decrypt_padded_vec_mut::<Pkcs7>(&bytes).ok()?;
    let text = String::from_utf8(plain).ok()?;
    let parsed: Value = serde_json::from_str(&text).ok()?;
    if parsed.is_object() { Some(parsed) } else { None }
}

pub fn parse_legacy_comment_body(value: &Value) -> Map<String, Value> {
    match value {
        Value::Object(m) => m.clone(),
        Value::String(s) => {
            if let Ok(parsed) = serde_json::from_str::<Value>(s) {
                if let Value::Object(m) = parsed { return m; }
            }
            match decrypt_legacy_comment_body(s) {
                Some(Value::Object(m)) => m,
                _ => Map::new(),
            }
        }
        _ => Map::new(),
    }
}

pub fn encrypt_legacy_comment_result(payload: &Value) -> String {
    use cbc::cipher::{block_padding::Pkcs7, BlockEncryptMut, KeyIvInit};
    let plain = serde_json::to_vec(payload).unwrap_or_default();
    let key = comment_key_bytes();
    type Enc = cbc::Encryptor<aes::Aes128>;
    let enc = Enc::new(&key.into(), &key.into());
    let ciphertext = enc.encrypt_padded_vec_mut::<Pkcs7>(&plain);
    hex::encode_upper(ciphertext)
}

pub fn send_legacy_comment_response(payload: &Value, data: Option<Value>) -> Value {
    let mut obj = Map::new();
    obj.insert("code".into(), json!(200));
    obj.insert("msg".into(), json!("success"));
    obj.insert("result".into(), Value::String(encrypt_legacy_comment_result(payload)));
    if let Some(d) = data {
        obj.insert("data".into(), d);
    }
    Value::Object(obj)
}

fn legacy_comment_id(value: &str) -> i64 { legacy_numeric_id(value) }

fn to_legacy_reply(reply: &CommentReplyRow, parent: &crate::models::CommentFull) -> Value {
    let reply_user = reply.user();
    let parent_user = &parent.user;
    let parent_id_legacy = legacy_comment_id(&parent.comment.id);
    let reply_user_id = crate::util::legacy_user_id_for_user(&reply_user);
    let parent_user_id = crate::util::legacy_user_id_for_user(parent_user);
    json!({
        "content": reply.content,
        "createTime": iso(&reply.created_at),
        "id": legacy_comment_id(&reply.id),
        "isFirstComment": false,
        "nickName": reply.u_nickname.clone().unwrap_or_default(),
        "objectId": legacy_numeric_id(&parent.comment.game_id),
        "objectType": 1000,
        "patentId": parent_id_legacy,
        "patentUserId": parent_user_id,
        "publisherId": reply_user_id,
        "replyCId": parent_id_legacy,
        "replyUserId": reply_user_id,
        "updateTime": iso(&reply.created_at)
    })
}

pub fn to_legacy_comment(comment: &crate::models::CommentFull) -> Value {
    let creator = &comment.user;
    let creator_id = crate::util::legacy_user_id_for_user(creator);
    json!({
        "commentContent": comment.comment.content,
        "commentId": legacy_comment_id(&comment.comment.id),
        "commentUserFace": creator.avatar_url.clone().unwrap_or_default(),
        "commentUserId": creator_id,
        "createTime": iso(&comment.comment.created_at),
        "likeCount": comment.comment.likes,
        "moreReply": if comment.replies.is_empty() { 0 } else { 1 },
        "nickName": creator.nickname.clone().unwrap_or_default(),
        "reply": comment.replies.iter().map(|r| to_legacy_reply(r, comment)).collect::<Vec<_>>()
    })
}

pub fn to_legacy_comment_detail(comment: &crate::models::CommentFull) -> Value {
    json!({ "comments": [to_legacy_comment(comment)] })
}

// ---------------------------------------------------------------------------
// Room auth JWT (HS256) compatible with jsonwebtoken output
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct RoomAuthClaims {
    pub sub: String,
    pub sid: String,
    pub iat: i64,
    pub exp: i64,
}

fn b64url(data: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(data)
}

fn b64url_decode(data: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(data).ok()
}

pub fn issue_room_auth_token(user_id: &str, session_id: &str, expires_at: &Option<NaiveDateTime>, secret: &str, now: NaiveDateTime) -> Result<String, String> {
    if secret.as_bytes().len() < 32 {
        return Err("ROOM_AUTH_TOKEN_SECRET must contain at least 32 bytes".into());
    }
    if user_id.is_empty() || session_id.is_empty() {
        return Err("Room auth token requires a user, session, and finite timestamps".into());
    }
    let expires = expires_at.ok_or_else(|| "Room auth token requires a user, session, and finite timestamps".to_string())?;
    let iat = now.and_utc().timestamp();
    let exp = expires.and_utc().timestamp();
    if exp <= iat {
        return Err("Room auth token cannot outlive an expired account session".into());
    }
    let header = json!({ "alg": "HS256", "typ": "JWT" });
    let claims = json!({
        "sub": user_id,
        "sid": session_id,
        "purpose": ROOM_TOKEN_PURPOSE,
        "iss": ROOM_TOKEN_ISSUER,
        "aud": ROOM_TOKEN_AUDIENCE,
        "iat": iat,
        "exp": exp
    });
    let signing_input = format!("{}.{}", b64url(&serde_json::to_vec(&header).unwrap()), b64url(&serde_json::to_vec(&claims).unwrap()));
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).map_err(|_| "bad secret".to_string())?;
    mac.update(signing_input.as_bytes());
    let sig = mac.finalize().into_bytes();
    Ok(format!("{}.{}", signing_input, b64url(&sig)))
}

pub fn verify_room_auth_token(token: &str, secret: &str, now: NaiveDateTime) -> Result<RoomAuthClaims, String> {
    if secret.as_bytes().len() < 32 {
        return Err("ROOM_AUTH_TOKEN_SECRET must contain at least 32 bytes".into());
    }
    if token.is_empty() { return Err("Invalid room auth token".into()); }
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 { return Err("Invalid room auth token".into()); }
    let header_bytes = b64url_decode(parts[0]).ok_or("Invalid room auth token")?;
    let header: Value = serde_json::from_slice(&header_bytes).map_err(|_| "Invalid room auth token")?;
    if header.get("alg").and_then(|v| v.as_str()) != Some("HS256") {
        return Err("Invalid room auth token".into());
    }
    let signing_input = format!("{}.{}", parts[0], parts[1]);
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).map_err(|_| "bad secret".to_string())?;
    mac.update(signing_input.as_bytes());
    let provided_sig = b64url_decode(parts[2]).ok_or("Invalid room auth token")?;
    mac.verify_slice(&provided_sig).map_err(|_| "Invalid room auth token")?;

    let payload_bytes = b64url_decode(parts[1]).ok_or("Invalid room auth token")?;
    let claims: Value = serde_json::from_slice(&payload_bytes).map_err(|_| "Invalid room auth token")?;
    let obj = claims.as_object().ok_or("Invalid room auth token")?;
    let iss = obj.get("iss").and_then(|v| v.as_str());
    if iss != Some(ROOM_TOKEN_ISSUER) { return Err("Invalid room auth token".into()); }
    let aud_ok = match obj.get("aud") {
        Some(Value::String(s)) => s == ROOM_TOKEN_AUDIENCE,
        Some(Value::Array(arr)) => arr.iter().any(|v| v.as_str() == Some(ROOM_TOKEN_AUDIENCE)),
        _ => false,
    };
    if !aud_ok { return Err("Invalid room auth token".into()); }
    if obj.get("purpose").and_then(|v| v.as_str()) != Some(ROOM_TOKEN_PURPOSE) {
        return Err("Invalid room auth token".into());
    }
    let sub = obj.get("sub").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).ok_or("Invalid room auth token")?;
    let sid = obj.get("sid").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).ok_or("Invalid room auth token")?;
    let iat = obj.get("iat").and_then(|v| v.as_f64()).filter(|v| v.is_finite()).ok_or("Invalid room auth token")? as i64;
    let exp = obj.get("exp").and_then(|v| v.as_f64()).filter(|v| v.is_finite()).ok_or("Invalid room auth token")? as i64;
    let now_secs = now.and_utc().timestamp();
    if exp <= now_secs { return Err("Invalid room auth token".into()); }
    Ok(RoomAuthClaims { sub: sub.to_string(), sid: sid.to_string(), iat, exp })
}

pub fn format_vip_expire_date(dt: &NaiveDateTime) -> String {
    // toISOString().slice(0,16).replace('T',' ')
    dt.format("%Y-%m-%d %H:%M").to_string()
}

pub fn now_naive() -> NaiveDateTime {
    Utc::now().naive_utc()
}

pub fn now_iso() -> String {
    let now = Utc::now();
    let dt = now.naive_utc();
    let _ = dt.with_nanosecond(0);
    format!("{}.{:03}Z", dt.format("%Y-%m-%dT%H:%M:%S"), now.timestamp_subsec_millis())
}

pub fn sha256_hex_lower(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn md5_hex_upper(input: &str) -> String {
    format!("{:X}", md5::compute(input.as_bytes()))
}

#[allow(dead_code)]
pub fn to_hex(bytes: &[u8]) -> String { hex::encode(bytes) }

#[allow(dead_code)]
pub fn player_id_from_legacy_user(player: &GamePlayerWithUser) -> i64 {
    let user = player.player_user();
    legacy_user_id_for_user(&user)
}

#[allow(dead_code)]
pub fn empty_body() -> Value { Value::Object(Map::new()) }
