use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use chrono::{Duration as ChronoDuration, Utc};
use serde_json::{json, Map, Value};

use crate::db;
use crate::error::{AppError, AppResult};
use crate::models::{User, UserSession};
use crate::state::AppState;
use crate::util::*;

#[derive(Clone, Debug)]
pub struct AuthCtx {
    pub user: User,
    pub session: UserSession,
}

pub async fn require_auth(
    state: &AppState,
    headers: &HeaderMap,
    body: &Map<String, Value>,
    query: &Map<String, Value>,
) -> AppResult<AuthCtx> {
    let creds = extract_session_credentials(headers, body, query);
    if creds.mcbox_key.is_none() && creds.token.is_none() {
        return Err(AppError::unauthorized("Authentication required"));
    }
    let session: Option<UserSession> = if let Some(key) = &creds.mcbox_key {
        sqlx::query_as("SELECT * FROM user_sessions WHERE mcbox_key = $1 LIMIT 1")
            .bind(key).fetch_optional(&state.pool).await?
    } else {
        sqlx::query_as("SELECT * FROM user_sessions WHERE token = $1 LIMIT 1")
            .bind(creds.token.as_ref().unwrap()).fetch_optional(&state.pool).await?
    };
    let Some(session) = session else { return Err(AppError::unauthorized("Invalid session")); };
    if is_token_expired(&session.expires_at) {
        return Err(AppError::unauthorized("Session expired"));
    }
    let user = db::get_user_by_id(&state.pool, &session.user_id).await?
        .ok_or_else(|| AppError::not_found("User not found"))?;
    Ok(AuthCtx { user, session })
}

pub async fn optional_auth(
    state: &AppState,
    headers: &HeaderMap,
    body: &Map<String, Value>,
    query: &Map<String, Value>,
) -> AppResult<Option<AuthCtx>> {
    let creds = extract_session_credentials(headers, body, query);
    if creds.mcbox_key.is_none() && creds.token.is_none() {
        return Ok(None);
    }
    require_auth(state, headers, body, query).await.map(Some)
}

fn is_local_key(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn opt_truthy_string(body: &Map<String, Value>, key: &str) -> Option<String> {
    body.get(key).filter(|v| js_truthy(v)).map(js_string)
}

fn pick_nullish(body: &Map<String, Value>, keys: &[&str]) -> Option<Value> {
    for k in keys {
        if let Some(v) = body.get(*k) {
            if !v.is_null() { return Some(v.clone()); }
        }
    }
    None
}

pub async fn login_local(State(state): State<AppState>, headers: HeaderMap, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let local_key = match body.get("localKey") {
        Some(Value::String(s)) if is_local_key(s) => s.clone(),
        _ => return Ok(json_response(400, error_body("A 256-bit local installation credential is required", 400))),
    };
    let uid = format!("local_{}", sha256_hex_lower(&local_key.to_lowercase()));
    let display_name = match body.get("nickname") {
        Some(Value::String(s)) if !s.trim().is_empty() => s.trim().chars().take(40).collect::<String>(),
        _ => "Jogador local".to_string(),
    };
    let user = db::find_or_create_local_user(&state.pool, &uid, &display_name).await?;
    let session = db::create_session(&state.pool, &user.id, None).await?;
    let mut response = build_box_user_info_response(&user, Some(&session), 0);
    if let Some(obj) = response.as_object_mut() {
        obj.insert("authProvider".into(), json!("local"));
    }
    let mut resp = send_legacy_response(&headers, &response);
    let token = session.mcbox_key.clone().unwrap_or_default();
    add_set_cookie(&mut resp, &mcbox_cookie(&token, 30 * 24 * 60 * 60, false));
    Ok(resp)
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let creds = extract_session_credentials(&headers, &body, &query);
    let credential = creds.mcbox_key.or(creds.token);
    if let Some(cred) = credential {
        if !cred.is_empty() {
            db::delete_session_by_credential(&state.pool, &cred).await?;
        }
    }
    let mut resp = json_response(200, json!({ "code": 200, "msg": "success" }));
    add_set_cookie(&mut resp, &clear_mcbox_cookie(false));
    Ok(resp)
}

async fn social_login(
    state: &AppState,
    headers: &HeaderMap,
    body: &Map<String, Value>,
    provider: &str,
    id_key: &str,
) -> AppResult<Response> {
    let social_id = opt_truthy_string(body, id_key);
    let Some(social_id) = social_id else {
        let label = if provider == "facebook" { "Facebook" } else { "Twitter" };
        return Ok(json_response(400, error_body(&format!("{} ID is required", label), 400)));
    };
    let mut user = db::find_or_create_user_by_social(&state.pool, &social_id, provider).await?;
    let email = opt_truthy_string(body, "email");
    let name = opt_truthy_string(body, "name");
    let avatar = opt_truthy_string(body, "avatarUrl");
    if email.is_some() {
        user = db::update_user_account(&state.pool, &user.id, db::UserUpdate { email, ..Default::default() }).await?;
    }
    if name.is_some() || avatar.is_some() {
        user = db::update_user_account(&state.pool, &user.id, db::UserUpdate { nickname: name, avatar_url: avatar, ..Default::default() }).await?;
    }
    let session = db::create_session(&state.pool, &user.id, None).await?;
    let response = build_box_user_info_response(&user, Some(&session), 0);
    let mut resp = send_legacy_response(headers, &response);
    let token = session.mcbox_key.clone().unwrap_or_default();
    let secure = state.config.node_env == "production";
    add_set_cookie(&mut resp, &mcbox_cookie(&token, 365 * 24 * 60 * 60, secure));
    Ok(resp)
}

pub async fn login_facebook(State(state): State<AppState>, headers: HeaderMap, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    social_login(&state, &headers, &body, "facebook", "facebookId").await
}

pub async fn login_twitter(State(state): State<AppState>, headers: HeaderMap, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    social_login(&state, &headers, &body, "twitter", "twitterId").await
}

struct GoogleTokenInfo {
    sub: String,
    email: Option<String>,
    name: Option<String>,
    picture: Option<String>,
}

fn is_likely_jwt(val: Option<&Value>) -> bool {
    match val {
        Some(Value::String(s)) => s.len() > 30 && s.split('.').count() == 3,
        _ => false,
    }
}

async fn verify_google_token(google_client_ids: &[String], id_token: &str) -> Option<GoogleTokenInfo> {
    if id_token.is_empty() || google_client_ids.is_empty() { return None; }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build().ok()?;
    let response = client
        .get("https://oauth2.googleapis.com/tokeninfo")
        .query(&[("id_token", id_token)])
        .send().await.ok()?;
    if !response.status().is_success() { return None; }
    let info: Value = response.json().await.ok()?;
    let iss = info.get("iss").and_then(|v| v.as_str()).unwrap_or("");
    if iss != "accounts.google.com" && iss != "https://accounts.google.com" { return None; }
    let aud = info.get("aud").and_then(|v| v.as_str()).unwrap_or("");
    if !google_client_ids.iter().any(|id| id == aud) { return None; }
    let now = Utc::now().timestamp() as f64;
    let exp_val = info.get("exp").cloned().unwrap_or(Value::Null);
    let exp = js_number(&exp_val);
    if !exp.is_finite() || exp <= now { return None; }
    let sub = info.get("sub").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if sub.is_empty() { return None; }
    let email = info.get("email").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    let name = info.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    let picture = info.get("picture").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    Some(GoogleTokenInfo { sub, email, name, picture })
}

pub async fn login_google(State(state): State<AppState>, headers: HeaderMap, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let google_id_raw = body.get("googleId");
    let explicit_token = body.get("idToken").filter(|v| v.as_str().map(|s| !s.is_empty()).unwrap_or(false));
    let credential = body.get("credential").filter(|v| v.as_str().map(|s| !s.is_empty()).unwrap_or(false));
    let token_field = body.get("token").filter(|v| is_likely_jwt(Some(v)));
    let google_raw_jwt = google_id_raw.filter(|v| is_likely_jwt(Some(v)));
    let id_token_candidate: Option<String> = explicit_token
        .or(credential)
        .or(token_field)
        .or(google_raw_jwt)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let Some(candidate) = id_token_candidate else {
        return Ok(json_response(401, error_body("A verified Google ID token is required; use login_local for local accounts", 401)));
    };

    let Some(info) = verify_google_token(&state.config.google_client_ids, &candidate).await else {
        return Ok(json_response(401, error_body("Invalid Google token", 401)));
    };

    let google_id = info.sub;
    let email = opt_truthy_string(&body, "email").or(info.email);
    let name = opt_truthy_string(&body, "google").or_else(|| opt_truthy_string(&body, "name")).or(info.name);
    let avatar = opt_truthy_string(&body, "avatar").or_else(|| opt_truthy_string(&body, "avatarUrl")).or(info.picture);

    if google_id.trim().is_empty() {
        return Ok(json_response(400, error_body("Google ID or token is required", 400)));
    }

    let mut user = db::find_or_create_user_by_social(&state.pool, &google_id, "google").await?;
    if email.is_some() {
        user = db::update_user_account(&state.pool, &user.id, db::UserUpdate { email, ..Default::default() }).await?;
    }
    if name.is_some() || avatar.is_some() {
        user = db::update_user_account(&state.pool, &user.id, db::UserUpdate { nickname: name, avatar_url: avatar, ..Default::default() }).await?;
    }
    let session = db::create_session(&state.pool, &user.id, None).await?;
    let response = build_box_user_info_response(&user, Some(&session), 0);
    let mut resp = send_legacy_response(&headers, &response);
    let token = session.mcbox_key.clone().unwrap_or_default();
    // Mirror the explicit Set-Cookie overwrite used by the legacy handler.
    if let Ok(value) = axum::http::HeaderValue::from_str(&format!("mcboxkey={}; Path=/; Max-Age={}", token, 365 * 24 * 60 * 60)) {
        resp.headers_mut().insert(axum::http::header::SET_COOKIE, value);
    }
    Ok(resp)
}

pub async fn generic_auth(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let device_id = body.get("deviceId").filter(|v| js_truthy(v)).map(js_string);
    let creds = extract_session_credentials(&headers, &body, &query);
    let mut user: Option<User> = None;
    if let Some(key) = &creds.mcbox_key {
        user = db::get_user_by_mcbox_key(&state.pool, key).await?;
    }
    if user.is_none() {
        if let Some(token) = &creds.token {
            user = db::get_user_by_session_token(&state.pool, token).await?;
        }
    }
    let user = match user {
        Some(u) => u,
        None => db::create_user(&state.pool, db::NewUser {
            uid: None, nickname: None, avatar_url: None, sex: None, email: None,
            device_info: device_id.clone(),
        }).await?,
    };
    let session = db::create_session(&state.pool, &user.id, device_id.as_deref()).await?;
    Ok(json_response(200, build_login_online_response(&user, &session)))
}

pub async fn create_visitor(State(state): State<AppState>, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let device_id = body.get("deviceId").filter(|v| js_truthy(v)).map(js_string);
    let nickname = body.get("nickname").filter(|v| js_truthy(v)).map(js_string)
        .unwrap_or_else(|| format!("Visitor_{}", now_millis()));
    let user = db::create_user(&state.pool, db::NewUser {
        uid: None, nickname: Some(nickname), avatar_url: None, sex: None, email: None,
        device_info: device_id.clone(),
    }).await?;
    let session = db::create_session(&state.pool, &user.id, device_id.as_deref()).await?;
    Ok(json_response(200, build_login_online_response(&user, &session)))
}

pub async fn get_logined_info(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let user = db::get_user_by_id(&state.pool, &auth.user.id).await?
        .ok_or_else(|| AppError::not_found("User not found"))?;
    let response = build_box_user_info_response(&user, Some(&auth.session), 0);
    Ok(send_legacy_response(&headers, &response))
}

pub async fn update_online_nick_name(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let nickname_value = pick_nullish(&body, &["nickname", "nickName"]);
    let Some(nickname_value) = nickname_value.filter(|v| js_truthy(v)) else {
        return Ok(json_response(400, error_body("Nickname is required", 400)));
    };
    let user = db::update_user_account(&state.pool, &auth.user.id, db::UserUpdate {
        nickname: Some(js_string(&nickname_value)), ..Default::default()
    }).await?;
    let response = build_box_user_info_response(&user, Some(&auth.session), 0);
    Ok(send_legacy_response(&headers, &response))
}

pub async fn update_face(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(avatar) = body.get("avatarUrl").filter(|v| js_truthy(v)) else {
        return Ok(json_response(400, error_body("Avatar URL is required", 400)));
    };
    let user = db::update_user_account(&state.pool, &auth.user.id, db::UserUpdate {
        avatar_url: Some(js_string(avatar)), ..Default::default()
    }).await?;
    let response = build_box_user_info_response(&user, Some(&auth.session), 0);
    Ok(send_legacy_response(&headers, &response))
}

pub async fn update_account(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let nickname = pick_nullish(&body, &["nickname", "nickName"]).map(|v| js_string(&v));
    let avatar_url = pick_nullish(&body, &["avatar_url", "avatarUrl"]).map(|v| js_string(&v));
    let email = pick_nullish(&body, &["email"]).map(|v| js_string(&v));
    let sex = pick_nullish(&body, &["sex"]).and_then(|v| {
        let n = js_number(&v);
        if n.is_finite() { Some(n.trunc() as i32) } else { None }
    });
    let user = db::update_user_account(&state.pool, &auth.user.id, db::UserUpdate { nickname, avatar_url, email, sex }).await?;
    let response = build_box_user_info_response(&user, Some(&auth.session), 0);
    Ok(send_legacy_response(&headers, &response))
}

pub async fn get_push_token(State(_state): State<AppState>, headers: HeaderMap, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let legacy_user_id = ["fromUserId", "userId", "uid"].iter()
        .find_map(|k| body.get(*k).filter(|v| js_truthy(v)).cloned())
        .unwrap_or(json!(1));
    let token = format!("legacy_push_{}", js_string(&legacy_user_id));
    let response = build_anonymous_im_token_info_response(&legacy_user_id, &token);
    Ok(send_legacy_response(&headers, &response))
}

pub async fn test_login_google(State(_state): State<AppState>) -> AppResult<Response> {
    let user = User {
        id: "00000000-0000-0000-0000-000000000001".into(),
        uid: "test123".into(),
        nickname: Some("Test User".into()),
        avatar_url: Some("https://example.com/avatar.jpg".into()),
        sex: Some(0), email: None, device_info: None, vip_level: 0, vip_expire_date: None,
        created_at: Utc::now().naive_utc(),
    };
    let session = UserSession {
        id: "test-session-id".into(), user_id: user.id.clone(),
        token: Some("test_token".into()), im_token: Some("test_im_token".into()),
        mcbox_key: Some("test_mcbox_key_12345".into()), device_id: None,
        created_at: Utc::now().naive_utc(), expires_at: None,
    };
    let response = build_box_user_info_response(&user, Some(&session), 0);
    let mut resp = json_response(200, response);
    add_set_cookie(&mut resp, &mcbox_cookie("test_mcbox_key_12345", 365 * 24 * 60 * 60, false));
    Ok(resp)
}

pub async fn test_google_login_response(State(_state): State<AppState>) -> AppResult<Response> {
    let user = User {
        id: "00000000-0000-0000-0000-000000000001".into(),
        uid: "test123".into(),
        nickname: Some("Test User".into()),
        avatar_url: Some("https://example.com/avatar.jpg".into()),
        sex: Some(0), email: None, device_info: None, vip_level: 0, vip_expire_date: None,
        created_at: Utc::now().naive_utc(),
    };
    let session = UserSession {
        id: "test-session-id".into(), user_id: user.id.clone(),
        token: Some("test_token".into()), im_token: Some("test_im_token".into()),
        mcbox_key: Some("test_mcbox_key_12345".into()), device_id: None,
        created_at: Utc::now().naive_utc(), expires_at: None,
    };
    let response = build_box_user_info_response(&user, Some(&session), 0);
    let pretty = serde_json::to_string_pretty(&response).unwrap_or_default();
    let html = format!("<html><body><h1>Resposta do Login Google (TEST)</h1><pre>{}</pre></body></html>", pretty);
    Ok((StatusCode::OK, [("content-type", "text/html; charset=utf-8")], html).into_response())
}

#[allow(dead_code)]
pub fn future_date(days: i64) -> chrono::NaiveDateTime {
    Utc::now().naive_utc() + ChronoDuration::days(days)
}
