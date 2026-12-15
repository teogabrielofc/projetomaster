use std::collections::{HashMap, HashSet};

use chrono::{Duration as ChronoDuration, NaiveDateTime, Utc};
use serde_json::{json, Value};
use sqlx::{PgPool, Postgres, QueryBuilder, Row};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::util::*;

fn new_uuid() -> String { Uuid::new_v4().to_string() }

fn is_safe_integer(v: f64) -> bool {
    v.is_finite() && v.fract() == 0.0 && v.abs() <= 9_007_199_254_740_991.0
}

fn now() -> NaiveDateTime { Utc::now().naive_utc() }

// ---------------------------------------------------------------------------
// Users / sessions
// ---------------------------------------------------------------------------

pub async fn find_or_create_local_user(pool: &PgPool, uid: &str, nickname: &str) -> AppResult<User> {
    let id = new_uuid();
    let result = sqlx::query(
        "INSERT INTO users (id, uid, nickname, device_info) VALUES ($1, $2, $3, 'local') ON CONFLICT (uid) DO NOTHING"
    ).bind(&id).bind(uid).bind(nickname).execute(pool).await;
    match result {
        Ok(_) => {}
        Err(e) => return Err(e.into()),
    }
    let user: User = sqlx::query_as("SELECT * FROM users WHERE uid = $1")
        .bind(uid)
        .fetch_one(pool)
        .await?;
    // Ensure balance exists (nested create in Prisma only ran when inserting).
    ensure_balance(pool, &user.id).await?;
    Ok(user)
}

pub async fn ensure_balance(pool: &PgPool, user_id: &str) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO user_balances (id, user_id, balance, coupon_balance, currency) VALUES ($1, $2, 0, 0, 'USD') ON CONFLICT (user_id) DO NOTHING"
    ).bind(new_uuid()).bind(user_id).execute(pool).await?;
    Ok(())
}

pub struct NewUser {
    pub uid: Option<String>,
    pub nickname: Option<String>,
    pub avatar_url: Option<String>,
    pub sex: Option<i32>,
    pub email: Option<String>,
    pub device_info: Option<String>,
}

pub async fn create_user(pool: &PgPool, data: NewUser) -> AppResult<User> {
    let uid = data.uid.filter(|u| !u.is_empty()).unwrap_or_else(generate_uid);
    let nickname = data.nickname.filter(|n| !n.is_empty())
        .unwrap_or_else(|| format!("User_{}", uid.chars().take(6).collect::<String>()));
    let id = new_uuid();
    let user: User = sqlx::query_as(
        "INSERT INTO users (id, uid, nickname, avatar_url, sex, email, device_info) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *"
    )
    .bind(&id).bind(&uid).bind(&nickname)
    .bind(&data.avatar_url).bind(data.sex).bind(&data.email).bind(&data.device_info)
    .fetch_one(pool).await?;
    ensure_balance(pool, &user.id).await?;
    Ok(user)
}

pub async fn create_session(pool: &PgPool, user_id: &str, device_id: Option<&str>) -> AppResult<UserSession> {
    let id = new_uuid();
    let token = generate_token();
    let mcbox_key = generate_mcbox_key();
    let im_token = generate_token();
    let expires_at = now() + ChronoDuration::days(30);
    let session: UserSession = sqlx::query_as(
        "INSERT INTO user_sessions (id, user_id, token, im_token, mcbox_key, device_id, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *"
    )
    .bind(&id).bind(user_id).bind(&token).bind(&im_token).bind(&mcbox_key).bind(device_id).bind(expires_at)
    .fetch_one(pool).await?;
    Ok(session)
}

pub async fn find_or_create_user_by_social(pool: &PgPool, social_id: &str, provider: &str) -> AppResult<User> {
    let device_info = format!("{}_{}", provider, social_id);
    let existing: Option<User> = sqlx::query_as("SELECT * FROM users WHERE device_info = $1 LIMIT 1")
        .bind(&device_info).fetch_optional(pool).await?;
    if let Some(u) = existing { return Ok(u); }
    create_user(pool, NewUser {
        uid: None,
        nickname: Some(format!("{}User", provider)),
        avatar_url: None,
        sex: None,
        email: None,
        device_info: Some(device_info),
    }).await
}

pub async fn get_user_by_uid(pool: &PgPool, uid: &str) -> AppResult<Option<User>> {
    Ok(sqlx::query_as("SELECT * FROM users WHERE uid = $1").bind(uid).fetch_optional(pool).await?)
}

pub async fn get_user_by_id(pool: &PgPool, id: &str) -> AppResult<Option<User>> {
    Ok(sqlx::query_as("SELECT * FROM users WHERE id = $1").bind(id).fetch_optional(pool).await?)
}

pub async fn get_sessions_by_user(pool: &PgPool, user_id: &str) -> AppResult<Vec<UserSession>> {
    Ok(sqlx::query_as("SELECT * FROM user_sessions WHERE user_id = $1").bind(user_id).fetch_all(pool).await?)
}

pub async fn get_user_by_legacy_id(pool: &PgPool, value: &Value) -> AppResult<Option<User>> {
    let numeric = js_number(value);
    if !is_safe_integer(numeric) || numeric <= 0.0 { return Ok(None); }
    let target = numeric as i64;
    let users: Vec<User> = sqlx::query_as("SELECT * FROM users").fetch_all(pool).await?;
    Ok(users.into_iter().find(|u| legacy_user_id_for_user(u) == target))
}

#[derive(Default)]
pub struct UserUpdate {
    pub nickname: Option<String>,
    pub avatar_url: Option<String>,
    pub email: Option<String>,
    pub sex: Option<i32>,
}

pub async fn update_user_account(pool: &PgPool, user_id: &str, data: UserUpdate) -> AppResult<User> {
    let mut user: User = sqlx::query_as("SELECT * FROM users WHERE id = $1")
        .bind(user_id).fetch_one(pool).await?;
    if let Some(nickname) = data.nickname {
        user = sqlx::query_as("UPDATE users SET nickname = $2 WHERE id = $1 RETURNING *")
            .bind(user_id).bind(nickname).fetch_one(pool).await?;
    }
    if let Some(avatar_url) = data.avatar_url {
        user = sqlx::query_as("UPDATE users SET avatar_url = $2 WHERE id = $1 RETURNING *")
            .bind(user_id).bind(avatar_url).fetch_one(pool).await?;
    }
    if let Some(email) = data.email {
        user = sqlx::query_as("UPDATE users SET email = $2 WHERE id = $1 RETURNING *")
            .bind(user_id).bind(email).fetch_one(pool).await?;
    }
    if let Some(sex) = data.sex {
        user = sqlx::query_as("UPDATE users SET sex = $2 WHERE id = $1 RETURNING *")
            .bind(user_id).bind(sex).fetch_one(pool).await?;
    }
    Ok(user)
}

pub async fn delete_session_by_credential(pool: &PgPool, credential: &str) -> AppResult<bool> {
    if credential.is_empty() { return Ok(false); }
    let found: Option<(String,)> = sqlx::query_as("SELECT id FROM user_sessions WHERE token = $1 OR mcbox_key = $1 LIMIT 1")
        .bind(credential).fetch_optional(pool).await?;
    let Some((id,)) = found else { return Ok(false); };
    let res = sqlx::query("DELETE FROM user_sessions WHERE id = $1 AND (token = $2 OR mcbox_key = $2)")
        .bind(&id).bind(credential).execute(pool).await?;
    Ok(res.rows_affected() == 1)
}

pub async fn get_user_by_mcbox_key(pool: &PgPool, key: &str) -> AppResult<Option<User>> {
    let row: Option<User> = sqlx::query_as(
        "SELECT u.* FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.mcbox_key = $1 LIMIT 1"
    ).bind(key).fetch_optional(pool).await?;
    Ok(row)
}

pub async fn get_user_by_session_token(pool: &PgPool, token: &str) -> AppResult<Option<User>> {
    let row: Option<User> = sqlx::query_as(
        "SELECT u.* FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1 LIMIT 1"
    ).bind(token).fetch_optional(pool).await?;
    Ok(row)
}

pub async fn get_valid_session_by_credential(pool: &PgPool, credential: &str) -> AppResult<Option<(UserSession, User)>> {
    let session: Option<UserSession> = sqlx::query_as("SELECT * FROM user_sessions WHERE token = $1 OR mcbox_key = $1 LIMIT 1")
        .bind(credential).fetch_optional(pool).await?;
    let Some(session) = session else { return Ok(None); };
    if is_token_expired(&session.expires_at) { return Ok(None); }
    let user: Option<User> = sqlx::query_as("SELECT * FROM users WHERE id = $1").bind(&session.user_id).fetch_optional(pool).await?;
    match user { Some(u) => Ok(Some((session, u))), None => Ok(None) }
}

/// Requires a non-null future expiry (mirrors AuthService.getValidSessionById).
pub async fn get_valid_session_by_id(pool: &PgPool, session_id: &str) -> AppResult<Option<(UserSession, User)>> {
    let session: Option<UserSession> = sqlx::query_as("SELECT * FROM user_sessions WHERE id = $1")
        .bind(session_id).fetch_optional(pool).await?;
    let Some(session) = session else { return Ok(None); };
    let expires = match session.expires_at { Some(e) => e, None => return Ok(None) };
    if expires <= now() { return Ok(None); }
    let user: Option<User> = sqlx::query_as("SELECT * FROM users WHERE id = $1").bind(&session.user_id).fetch_optional(pool).await?;
    match user { Some(u) => Ok(Some((session, u))), None => Ok(None) }
}

/// Mirrors AuthService.getUserByValidSessionId (null expiry accepted).
pub async fn get_user_by_valid_session_id(pool: &PgPool, session_id: &str) -> AppResult<Option<User>> {
    let session: Option<UserSession> = sqlx::query_as("SELECT * FROM user_sessions WHERE id = $1")
        .bind(session_id).fetch_optional(pool).await?;
    let Some(session) = session else { return Ok(None); };
    if is_token_expired(&session.expires_at) { return Ok(None); }
    let user: Option<User> = sqlx::query_as("SELECT * FROM users WHERE id = $1").bind(&session.user_id).fetch_optional(pool).await?;
    Ok(user)
}

// ---------------------------------------------------------------------------
// Friends
// ---------------------------------------------------------------------------

pub async fn resolve_user_id(pool: &PgPool, identifier: &str) -> AppResult<String> {
    let direct: Option<(String,)> = sqlx::query_as("SELECT id FROM users WHERE id = $1 OR uid = $1 LIMIT 1")
        .bind(identifier).fetch_optional(pool).await?;
    if let Some((id,)) = direct { return Ok(id); }
    let numeric = js_number(&Value::String(identifier.to_string()));
    if is_safe_integer(numeric) && numeric > 0.0 {
        let target = numeric as i64;
        let users: Vec<User> = sqlx::query_as("SELECT * FROM users").fetch_all(pool).await?;
        if let Some(u) = users.into_iter().find(|u| legacy_user_id_for_user(u) == target) {
            return Ok(u.id);
        }
    }
    Err(AppError::not_found("User not found"))
}

async fn get_online_user_ids(pool: &PgPool, connected: &[(String, String)]) -> AppResult<HashSet<String>> {
    if connected.is_empty() { return Ok(HashSet::new()); }
    let connected_map: HashMap<String, String> = connected.iter().map(|(sid, uid)| (sid.clone(), uid.clone())).collect();
    let ids: Vec<String> = connected_map.keys().cloned().collect();
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT id, user_id FROM user_sessions WHERE id = ANY($1) AND (expires_at IS NULL OR expires_at > NOW())"
    ).bind(&ids).fetch_all(pool).await?;
    let mut online = HashSet::new();
    for (sid, uid) in rows {
        if connected_map.get(&sid) == Some(&uid) {
            online.insert(uid);
        }
    }
    Ok(online)
}

pub async fn get_friend_list(
    pool: &PgPool,
    user_id: &str,
    list_type: &str,
    connected: &[(String, String)],
) -> AppResult<Vec<MappedFriend>> {
    let received = list_type == "received";
    let online_ids = if list_type == "all" || list_type == "online" {
        get_online_user_ids(pool, connected).await?
    } else {
        HashSet::new()
    };
    if list_type == "online" && online_ids.is_empty() { return Ok(Vec::new()); }
    let status_filter: &str = if list_type == "pending" || list_type == "received" { "pending" } else { "accepted" };

    #[derive(sqlx::FromRow)]
    struct FriendJoinRow {
        status: String,
        p_id: String,
        p_uid: String,
        p_nickname: Option<String>,
        p_avatar_url: Option<String>,
        p_vip_level: i32,
    }

    // For received lists the profile is the requester (user_id side); otherwise the friend side.
    let sql = if received {
        "SELECT f.status, u.id AS p_id, u.uid AS p_uid, u.nickname AS p_nickname, u.avatar_url AS p_avatar_url, u.vip_level AS p_vip_level \
         FROM friends f JOIN users u ON u.id = f.user_id \
         WHERE f.friend_id = $1 AND f.status = $2 ORDER BY f.request_time DESC"
    } else {
        "SELECT f.status, u.id AS p_id, u.uid AS p_uid, u.nickname AS p_nickname, u.avatar_url AS p_avatar_url, u.vip_level AS p_vip_level \
         FROM friends f JOIN users u ON u.id = f.friend_id \
         WHERE f.user_id = $1 AND f.status = $2 ORDER BY f.accepted_time DESC"
    };
    let rows: Vec<FriendJoinRow> = sqlx::query_as(sql).bind(user_id).bind(status_filter).fetch_all(pool).await?;
    let mut out = Vec::new();
    for row in rows {
        let is_online = online_ids.contains(&row.p_id);
        let profile = User {
            id: row.p_id.clone(), uid: row.p_uid, nickname: row.p_nickname, avatar_url: row.p_avatar_url,
            sex: None, email: None, device_info: None, vip_level: row.p_vip_level,
            vip_expire_date: None, created_at: NaiveDateTime::UNIX_EPOCH,
        };
        let mapped = MappedFriend {
            legacy_user_id: legacy_user_id_for_user(&profile),
            nickname: profile.nickname.clone(),
            avatar_url: profile.avatar_url.clone(),
            vip_level: profile.vip_level,
            status: row.status,
            online_status: if is_online { "online".into() } else { "offline".into() },
        };
        if list_type == "online" && mapped.online_status != "online" { continue; }
        out.push(mapped);
    }
    Ok(out)
}

pub async fn search_friends(pool: &PgPool, user_id: &str, search_key: &str, start: i64, rows: i64) -> AppResult<Vec<User>> {
    let pattern = format!("%{}%", search_key);
    let users: Vec<User> = sqlx::query_as(
        "SELECT * FROM users WHERE (nickname ILIKE $2 OR uid ILIKE $2) AND id <> $1 OFFSET $3 LIMIT $4"
    ).bind(user_id).bind(pattern).bind(start).bind(rows).fetch_all(pool).await?;
    Ok(users)
}

pub async fn send_friend_request(pool: &PgPool, from_user_id: &str, to_friend_id: &str) -> AppResult<()> {
    if from_user_id == to_friend_id {
        return Err(AppError::bad_request("Cannot add yourself as a friend"));
    }
    let existing: Option<(String, String)> = sqlx::query_as(
        "SELECT id, status FROM friends WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1) LIMIT 1"
    ).bind(from_user_id).bind(to_friend_id).fetch_optional(pool).await?;
    if let Some((_, status)) = existing {
        if status == "accepted" { return Err(AppError::bad_request("Already friends")); }
        if status == "pending" { return Err(AppError::bad_request("Friend request already sent")); }
    }
    sqlx::query("INSERT INTO friends (id, user_id, friend_id, status) VALUES ($1,$2,$3,'pending')")
        .bind(new_uuid()).bind(from_user_id).bind(to_friend_id).execute(pool).await?;
    Ok(())
}

pub async fn accept_friend_request(pool: &PgPool, user_id: &str, friend_id: &str) -> AppResult<()> {
    let request: Option<(String,)> = sqlx::query_as(
        "SELECT id FROM friends WHERE user_id = $1 AND friend_id = $2 AND status = 'pending' LIMIT 1"
    ).bind(friend_id).bind(user_id).fetch_optional(pool).await?;
    let Some((request_id,)) = request else { return Err(AppError::not_found("Friend request not found")); };
    let accepted_at = now();
    sqlx::query("UPDATE friends SET status = 'accepted', accepted_time = $2 WHERE id = $1")
        .bind(&request_id).bind(accepted_at).execute(pool).await?;
    let reciprocal: Option<(String,)> = sqlx::query_as(
        "SELECT id FROM friends WHERE user_id = $1 AND friend_id = $2 LIMIT 1"
    ).bind(user_id).bind(friend_id).fetch_optional(pool).await?;
    if let Some((rid,)) = reciprocal {
        sqlx::query("UPDATE friends SET status = 'accepted', accepted_time = $2 WHERE id = $1")
            .bind(&rid).bind(accepted_at).execute(pool).await?;
    } else {
        sqlx::query("INSERT INTO friends (id, user_id, friend_id, status, accepted_time) VALUES ($1,$2,$3,'accepted',$4)")
            .bind(new_uuid()).bind(user_id).bind(friend_id).bind(accepted_at).execute(pool).await?;
    }
    Ok(())
}

pub async fn refuse_friend_request(pool: &PgPool, user_id: &str, friend_id: &str) -> AppResult<()> {
    let request: Option<(String,)> = sqlx::query_as(
        "SELECT id FROM friends WHERE user_id = $1 AND friend_id = $2 AND status = 'pending' LIMIT 1"
    ).bind(friend_id).bind(user_id).fetch_optional(pool).await?;
    let Some((request_id,)) = request else { return Err(AppError::not_found("Friend request not found")); };
    sqlx::query("DELETE FROM friends WHERE id = $1").bind(&request_id).execute(pool).await?;
    if let Some((rid,)) = sqlx::query_as::<_, (String,)>(
        "SELECT id FROM friends WHERE user_id = $1 AND friend_id = $2 LIMIT 1"
    ).bind(user_id).bind(friend_id).fetch_optional(pool).await? {
        sqlx::query("DELETE FROM friends WHERE id = $1").bind(&rid).execute(pool).await?;
    }
    Ok(())
}

pub async fn delete_friend(pool: &PgPool, user_id: &str, friend_id: &str) -> AppResult<()> {
    let friend_row: Option<(String,)> = sqlx::query_as(
        "SELECT id FROM friends WHERE user_id = $1 AND friend_id = $2 AND status = 'accepted' LIMIT 1"
    ).bind(user_id).bind(friend_id).fetch_optional(pool).await?;
    let Some((id,)) = friend_row else { return Err(AppError::not_found("Friend not found")); };
    sqlx::query("DELETE FROM friends WHERE id = $1").bind(&id).execute(pool).await?;
    if let Some((rid,)) = sqlx::query_as::<_, (String,)>(
        "SELECT id FROM friends WHERE user_id = $1 AND friend_id = $2 LIMIT 1"
    ).bind(friend_id).bind(user_id).fetch_optional(pool).await? {
        sqlx::query("DELETE FROM friends WHERE id = $1").bind(&rid).execute(pool).await?;
    }
    Ok(())
}

pub async fn get_person_info(pool: &PgPool, target_user_id: &str) -> AppResult<Option<User>> {
    Ok(sqlx::query_as("SELECT * FROM users WHERE id = $1").bind(target_user_id).fetch_optional(pool).await?)
}

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

fn first_filter(value: &Option<Value>) -> Option<Value> {
    match value {
        Some(Value::Array(arr)) => arr.first().cloned(),
        Some(v) => Some(v.clone()),
        None => None,
    }
}

pub struct GameListFilters {
    pub game_mode: Option<Value>,
    pub game_ver: Option<Value>,
    pub keyword: Option<Value>,
    pub app_ver_code: Option<Value>,
    pub status: Option<Value>,
    pub offset: Option<Value>,
    pub size: Option<Value>,
}

impl GameListFilters {
    pub fn from_map(map: &serde_json::Map<String, Value>) -> Self {
        Self {
            game_mode: map.get("gameMode").or_else(|| map.get("game_mode")).cloned(),
            game_ver: map.get("gameVer").or_else(|| map.get("game_ver")).cloned(),
            keyword: map.get("keyword").cloned(),
            app_ver_code: map.get("appVerCode").or_else(|| map.get("app_ver_code")).cloned(),
            status: map.get("status").cloned(),
            offset: map.get("offset").cloned(),
            size: map.get("size").cloned(),
        }
    }
}

async fn attach_creators(pool: &PgPool, games: Vec<Game>) -> AppResult<Vec<GameWithCreator>> {
    if games.is_empty() { return Ok(Vec::new()); }
    let mut ids: Vec<String> = games.iter().map(|g| g.creator_id.clone()).collect();
    ids.sort();
    ids.dedup();
    let creators: Vec<User> = sqlx::query_as("SELECT * FROM users WHERE id = ANY($1)").bind(&ids).fetch_all(pool).await?;
    let map: HashMap<String, User> = creators.into_iter().map(|u| (u.id.clone(), u)).collect();
    Ok(games.into_iter().map(|game| {
        let creator = map.get(&game.creator_id).cloned();
        GameWithCreator { game, creator }
    }).collect())
}

pub async fn list_games(pool: &PgPool, filters: &GameListFilters) -> AppResult<Vec<GameWithCreator>> {
    let mut qb: QueryBuilder<Postgres> = QueryBuilder::new("SELECT * FROM games WHERE ");
    let mut sep = qb.separated(" AND ");

    // game_mode
    if let Some(v) = first_filter(&filters.game_mode) {
        if !v.is_null() {
            let normalized = js_string(&v).trim().to_string();
            let lower = normalized.to_lowercase();
            if !matches!(lower.as_str(), "" | "0" | "0_all" | "all") {
                sep.push("game_mode = ").push_bind_unseparated(normalized);
            }
        }
    }
    // game_ver
    if let Some(v) = first_filter(&filters.game_ver) {
        if !v.is_null() {
            let trimmed = js_string(&v).trim().to_string();
            if !trimmed.is_empty() {
                sep.push("game_ver = ").push_bind_unseparated(trimmed);
            }
        }
    }
    // keyword
    if let Some(Value::String(kw)) = first_filter(&filters.keyword) {
        let trimmed = kw.trim().to_string();
        if !trimmed.is_empty() {
            sep.push("name ILIKE ").push_bind_unseparated(format!("%{}%", trimmed));
        }
    }
    // status
    let status_val = first_filter(&filters.status);
    let status_filter = match &status_val {
        Some(v) if js_truthy(v) => Some(js_string(v)),
        _ => None,
    };
    match status_filter {
        Some(status) => { sep.push("status = ").push_bind_unseparated(status); }
        None => { sep.push("status IN ('waiting', 'playing')"); }
    }
    drop(sep);

    let offset_val = first_filter(&filters.offset);
    let offset_n = offset_val.as_ref().map(js_number).unwrap_or(f64::NAN);
    let offset = if is_safe_integer(offset_n) && offset_n >= 0.0 { offset_n as i64 } else { 0 };
    let size_val = first_filter(&filters.size);
    let size_n = size_val.as_ref().map(js_number).unwrap_or(f64::NAN);
    let limit = if is_safe_integer(size_n) && size_n > 0.0 { size_n.min(50.0) as i64 } else { 50 };

    qb.push(" ORDER BY created_at DESC LIMIT ").push_bind(limit).push(" OFFSET ").push_bind(offset);
    let games: Vec<Game> = qb.build_query_as().fetch_all(pool).await?;
    attach_creators(pool, games).await
}

pub async fn list_games_by_creator_ids(pool: &PgPool, requested_ids: &[i64]) -> AppResult<Vec<GameWithCreator>> {
    if requested_ids.is_empty() { return Ok(Vec::new()); }
    let wanted: HashSet<i64> = requested_ids.iter().copied().collect();
    let users: Vec<(String, String)> = sqlx::query_as("SELECT id, uid FROM users").fetch_all(pool).await?;
    let creator_user_ids: Vec<String> = users.into_iter()
        .filter(|(_, uid)| wanted.contains(&legacy_numeric_id(uid)))
        .map(|(id, _)| id).collect();
    if creator_user_ids.is_empty() { return Ok(Vec::new()); }
    let games: Vec<Game> = sqlx::query_as(
        "SELECT * FROM games WHERE creator_id = ANY($1) AND status IN ('waiting', 'playing') ORDER BY created_at DESC"
    ).bind(&creator_user_ids).fetch_all(pool).await?;
    attach_creators(pool, games).await
}

pub async fn get_game_by_identifier_ref(pool: &PgPool, identifier: &str) -> AppResult<Option<Game>> {
    if identifier.is_empty() { return Ok(None); }
    if !identifier.chars().all(|c| c.is_ascii_digit()) {
        let game: Option<Game> = sqlx::query_as("SELECT * FROM games WHERE game_id = $1")
            .bind(identifier).fetch_optional(pool).await?;
        return Ok(game);
    }
    let numeric = js_number(&Value::String(identifier.to_string()));
    if !is_safe_integer(numeric) || numeric <= 0.0 || numeric > 2_147_483_647.0 {
        return Ok(None);
    }
    let numeric_i64 = numeric as i64;
    let persisted: Option<Game> = sqlx::query_as("SELECT * FROM games WHERE legacy_game_id = $1")
        .bind(numeric_i64 as i32).fetch_optional(pool).await?;
    if persisted.is_some() { return Ok(persisted); }

    let candidates: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT id, game_id, status FROM games WHERE legacy_game_id IS NULL"
    ).fetch_all(pool).await?;
    let matches: Vec<(String, String, String)> = candidates.into_iter()
        .filter(|(_, gid, _)| legacy_numeric_id(gid) == numeric_i64)
        .collect();
    if matches.len() != 1 { return Ok(None); }
    if matches[0].2 != "waiting" && matches[0].2 != "playing" { return Ok(None); }
    let game: Option<Game> = sqlx::query_as("SELECT * FROM games WHERE id = $1")
        .bind(&matches[0].0).fetch_optional(pool).await?;
    Ok(game)
}

async fn load_players(pool: &PgPool, game_id: &str) -> AppResult<Vec<GamePlayerWithUser>> {
    let players: Vec<GamePlayerWithUser> = sqlx::query_as(
        "SELECT gp.id, gp.game_id, gp.user_id, gp.role, gp.state, gp.joined_at, \
         u.id AS u_id, u.uid AS u_uid, u.nickname AS u_nickname, u.avatar_url AS u_avatar_url \
         FROM game_players gp JOIN users u ON u.id = gp.user_id WHERE gp.game_id = $1 ORDER BY gp.joined_at ASC"
    ).bind(game_id).fetch_all(pool).await?;
    Ok(players)
}

async fn load_game_full(pool: &PgPool, game: Game) -> AppResult<GameFull> {
    let creator: Option<User> = sqlx::query_as("SELECT * FROM users WHERE id = $1")
        .bind(&game.creator_id).fetch_optional(pool).await?;
    let players = load_players(pool, &game.id).await?;
    Ok(GameFull { game, creator, players })
}

pub async fn get_game_full_by_identifier(pool: &PgPool, identifier: &str) -> AppResult<Option<GameFull>> {
    match get_game_by_identifier_ref(pool, identifier).await? {
        Some(game) => Ok(Some(load_game_full(pool, game).await?)),
        None => Ok(None),
    }
}

pub async fn get_game_full_by_id(pool: &PgPool, id: &str) -> AppResult<Option<GameFull>> {
    let game: Option<Game> = sqlx::query_as("SELECT * FROM games WHERE id = $1").bind(id).fetch_optional(pool).await?;
    match game {
        Some(g) => Ok(Some(load_game_full(pool, g).await?)),
        None => Ok(None),
    }
}

pub struct NewGame {
    pub name: String,
    pub creator_id: String,
    pub game_mode: Option<String>,
    pub game_ver: Option<String>,
    pub game_map: Option<String>,
    pub max_players: Option<i32>,
    pub locked: Option<i32>,
    pub locked_player_ids: Option<Vec<i32>>,
    pub password: Option<String>,
    pub ip: Option<String>,
    pub port: Option<i32>,
    pub udp_ip: Option<String>,
    pub udp_port: Option<i32>,
}

pub async fn create_game(pool: &PgPool, data: NewGame) -> AppResult<Game> {
    let id = new_uuid();
    let game_id = generate_game_id();
    let max_players = data.max_players.filter(|v| *v != 0).unwrap_or(10);
    let locked = data.locked.unwrap_or(0);
    let locked_player_ids = data.locked_player_ids.unwrap_or_default();
    let ip = data.ip.filter(|s| !s.is_empty()).unwrap_or_else(|| "127.0.0.1".into());
    let port = data.port.filter(|v| *v != 0).unwrap_or(19132);
    let udp_ip = data.udp_ip.filter(|s| !s.is_empty()).unwrap_or_else(|| "127.0.0.1".into());
    let udp_port = data.udp_port.filter(|v| *v != 0).unwrap_or(19132);
    let game: Game = sqlx::query_as(
        "INSERT INTO games (id, game_id, name, creator_id, game_mode, game_ver, game_map, max_players, current_players, locked, locked_player_ids, password, ip, port, udp_ip, udp_port, status) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,$12,$13,$14,$15,'waiting') RETURNING *"
    )
    .bind(&id).bind(&game_id).bind(&data.name).bind(&data.creator_id)
    .bind(&data.game_mode).bind(&data.game_ver).bind(&data.game_map)
    .bind(max_players).bind(locked).bind(&locked_player_ids)
    .bind(&data.password).bind(&ip).bind(port).bind(&udp_ip).bind(udp_port)
    .fetch_one(pool).await?;
    Ok(game)
}

pub async fn join_game(pool: &PgPool, game_identifier: &str, user_id: &str, role: &str) -> AppResult<GameFull> {
    let game_ref = get_game_by_identifier_ref(pool, game_identifier).await?
        .ok_or_else(|| AppError::not_found("Game not found"))?;
    let mut tx = pool.begin().await?;

    let locked_game: Option<(String,)> = sqlx::query_as("SELECT \"id\" FROM \"games\" WHERE \"id\" = $1 FOR UPDATE")
        .bind(&game_ref.id).fetch_optional(&mut *tx).await?;
    if locked_game.is_none() { return Err(AppError::not_found("Game not found")); }

    let game: Option<Game> = sqlx::query_as("SELECT * FROM games WHERE id = $1")
        .bind(&game_ref.id).fetch_optional(&mut *tx).await?;
    let Some(game) = game else { return Err(AppError::not_found("Game not found")); };

    if game.status != "waiting" && game.status != "playing" {
        return Err(AppError::bad_request("Game has already started"));
    }

    let user: Option<User> = sqlx::query_as("SELECT * FROM users WHERE id = $1")
        .bind(user_id).fetch_optional(&mut *tx).await?;
    let Some(user) = user else { return Err(AppError::not_found("User not found")); };

    let legacy_player_id = legacy_user_id_for_user(&user);
    let denied: Option<(String,)> = sqlx::query_as(
        "SELECT id FROM game_denied_players WHERE game_id = $1 AND player_id = $2 LIMIT 1"
    ).bind(&game.id).bind(legacy_player_id as i32).fetch_optional(&mut *tx).await?;
    if denied.is_some() { return Err(AppError::forbidden("Player is denied from this game")); }

    let existing: Option<(String,)> = sqlx::query_as(
        "SELECT id FROM game_players WHERE game_id = $1 AND user_id = $2 LIMIT 1"
    ).bind(&game.id).bind(user_id).fetch_optional(&mut *tx).await?;
    if existing.is_some() {
        let existing_game: Option<Game> = sqlx::query_as("SELECT * FROM games WHERE id = $1")
            .bind(&game.id).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        let Some(existing_game) = existing_game else { return Err(AppError::not_found("Game not found")); };
        return load_game_full(pool, existing_game).await;
    }

    if game.locked == 1 && game.creator_id != user_id && !game.locked_player_ids.contains(&(legacy_player_id as i32)) {
        return Err(AppError::forbidden("Game is locked"));
    }
    if game.current_players >= game.max_players {
        return Err(AppError::bad_request("Game is full"));
    }

    sqlx::query("INSERT INTO game_players (id, game_id, user_id, role, state) VALUES ($1,$2,$3,$4,'joined')")
        .bind(new_uuid()).bind(&game.id).bind(user_id).bind(role).execute(&mut *tx).await?;
    sqlx::query("UPDATE games SET current_players = current_players + 1 WHERE id = $1")
        .bind(&game.id).execute(&mut *tx).await?;
    tx.commit().await?;
    load_game_full_by_id_required(pool, &game.id).await
}

async fn load_game_full_by_id_required(pool: &PgPool, id: &str) -> AppResult<GameFull> {
    get_game_full_by_id(pool, id).await?.ok_or_else(|| AppError::not_found("Game not found"))
}

pub async fn leave_game(pool: &PgPool, game_identifier: &str, user_id: &str) -> AppResult<GameFull> {
    let game_full = get_game_full_by_identifier(pool, game_identifier).await?
        .ok_or_else(|| AppError::not_found("Game not found"))?;
    let player: Option<(String,)> = sqlx::query_as(
        "SELECT id FROM game_players WHERE game_id = $1 AND user_id = $2 LIMIT 1"
    ).bind(&game_full.game.id).bind(user_id).fetch_optional(pool).await?;
    if let Some((pid,)) = player {
        sqlx::query("DELETE FROM game_players WHERE id = $1").bind(&pid).execute(pool).await?;
        sqlx::query("UPDATE games SET current_players = current_players - 1 WHERE id = $1")
            .bind(&game_full.game.id).execute(pool).await?;
    }
    Ok(game_full)
}

pub async fn update_game_status(pool: &PgPool, game_identifier: &str, status: &str) -> AppResult<GameFull> {
    let game_ref = get_game_by_identifier_ref(pool, game_identifier).await?
        .ok_or_else(|| AppError::not_found("Game not found"))?;
    let updated: Game = sqlx::query_as("UPDATE games SET status = $2 WHERE id = $1 RETURNING *")
        .bind(&game_ref.id).bind(status).fetch_one(pool).await?;
    load_game_full(pool, updated).await
}

pub async fn mark_player_in_game(pool: &PgPool, game_identifier: &str, user_id: &str) -> AppResult<&'static str> {
    let Some(game) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok("not_found"); };
    let res = sqlx::query("UPDATE game_players SET state = 'in_game' WHERE game_id = $1 AND user_id = $2")
        .bind(&game.id).bind(user_id).execute(pool).await?;
    Ok(if res.rows_affected() > 0 { "updated" } else { "not_member" })
}

pub async fn report_player_out(pool: &PgPool, game_identifier: &str, user_id: &str) -> AppResult<&'static str> {
    let Some(game) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok("not_found"); };
    let mut tx = pool.begin().await?;
    let removed = sqlx::query("DELETE FROM game_players WHERE game_id = $1 AND user_id = $2")
        .bind(&game.id).bind(user_id).execute(&mut *tx).await?;
    if removed.rows_affected() == 0 {
        tx.commit().await?;
        return Ok("unchanged");
    }
    sqlx::query("UPDATE games SET current_players = current_players - 1 WHERE id = $1 AND current_players > 0")
        .bind(&game.id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok("updated")
}

pub async fn start_game_if_creator(pool: &PgPool, game_identifier: &str, creator_id: &str) -> AppResult<&'static str> {
    let Some(game) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok("not_found"); };
    if game.creator_id != creator_id { return Ok("forbidden"); }
    if game.status == "playing" { return Ok("unchanged"); }
    if game.status != "waiting" { return Ok("inactive"); }
    let res = sqlx::query("UPDATE games SET status = 'playing' WHERE id = $1 AND creator_id = $2 AND status = 'waiting'")
        .bind(&game.id).bind(creator_id).execute(pool).await?;
    if res.rows_affected() > 0 { return Ok("updated"); }
    let latest: Option<(String,)> = sqlx::query_as("SELECT status FROM games WHERE id = $1")
        .bind(&game.id).fetch_optional(pool).await?;
    Ok(match latest {
        Some((s,)) if s == "playing" => "unchanged",
        _ => "inactive",
    })
}

pub async fn delete_game_if_creator(pool: &PgPool, game_identifier: &str, creator_id: &str) -> AppResult<bool> {
    let Some(game) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok(false); };
    let res = sqlx::query("DELETE FROM games WHERE id = $1 AND creator_id = $2")
        .bind(&game.id).bind(creator_id).execute(pool).await?;
    Ok(res.rows_affected() == 1)
}

pub async fn update_player_count_if_creator(pool: &PgPool, game_identifier: &str, creator_id: &str, player_count: i64) -> AppResult<&'static str> {
    let Some(game) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok("not_found"); };
    if game.creator_id != creator_id { return Ok("forbidden"); }
    if player_count > game.max_players as i64 { return Ok("capacity_exceeded"); }
    let res = sqlx::query("UPDATE games SET current_players = $3 WHERE id = $1 AND creator_id = $2 AND max_players >= $3")
        .bind(&game.id).bind(creator_id).bind(player_count as i32).execute(pool).await?;
    if res.rows_affected() == 1 { return Ok("updated"); }
    let current: Option<(String, i32)> = sqlx::query_as("SELECT creator_id, max_players FROM games WHERE id = $1")
        .bind(&game.id).fetch_optional(pool).await?;
    match current {
        None => Ok("not_found"),
        Some((cid, _)) if cid != creator_id => Ok("forbidden"),
        _ => Ok("capacity_exceeded"),
    }
}

pub async fn update_game_error_count_if_creator(pool: &PgPool, game_identifier: &str, creator_id: &str, error_count: i32) -> AppResult<&'static str> {
    let Some(game) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok("not_found"); };
    if game.creator_id != creator_id { return Ok("forbidden"); }
    let res = sqlx::query("UPDATE games SET errcnt = $3 WHERE id = $1 AND creator_id = $2")
        .bind(&game.id).bind(creator_id).bind(error_count).execute(pool).await?;
    if res.rows_affected() == 1 { return Ok("updated"); }
    let exists: Option<(String,)> = sqlx::query_as("SELECT id FROM games WHERE id = $1").bind(&game.id).fetch_optional(pool).await?;
    Ok(if exists.is_some() { "forbidden" } else { "not_found" })
}

pub async fn update_game_lock_if_creator(pool: &PgPool, game_identifier: &str, creator_id: &str, locked: i32, requested_player_ids: &[i64]) -> AppResult<&'static str> {
    let Some(game_ref) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok("not_found"); };
    let mut tx = pool.begin().await?;
    let lock_row: Option<(String,)> = sqlx::query_as("SELECT \"id\" FROM \"games\" WHERE \"id\" = $1 FOR UPDATE")
        .bind(&game_ref.id).fetch_optional(&mut *tx).await?;
    if lock_row.is_none() { return Ok("not_found"); }
    let game: Option<Game> = sqlx::query_as("SELECT * FROM games WHERE id = $1")
        .bind(&game_ref.id).fetch_optional(&mut *tx).await?;
    let Some(game) = game else { return Ok("not_found"); };
    if game.creator_id != creator_id { return Ok("forbidden"); }

    #[derive(sqlx::FromRow)]
    struct PlayerUidRow { user_id: String, uid: String }
    let player_rows: Vec<PlayerUidRow> = sqlx::query_as(
        "SELECT gp.user_id, u.uid FROM game_players gp JOIN users u ON u.id = gp.user_id WHERE gp.game_id = $1"
    ).bind(&game.id).fetch_all(&mut *tx).await?;
    let current_ids: HashSet<i64> = player_rows.iter().map(|r| {
        let u = User { id: r.user_id.clone(), uid: r.uid.clone(), nickname: None, avatar_url: None, sex: None, email: None, device_info: None, vip_level: 0, vip_expire_date: None, created_at: NaiveDateTime::UNIX_EPOCH };
        legacy_user_id_for_user(&u)
    }).collect();

    let mut allowed: Vec<i32> = Vec::new();
    if locked == 1 {
        for id in requested_player_ids {
            if current_ids.contains(id) && !allowed.contains(&(*id as i32)) {
                allowed.push(*id as i32);
            }
        }
    }
    sqlx::query("UPDATE games SET locked = $2, locked_player_ids = $3 WHERE id = $1")
        .bind(&game.id).bind(locked).bind(&allowed).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok("updated")
}

pub async fn set_game_player_denied(pool: &PgPool, game_identifier: &str, creator_id: &str, player_id: i64, denied: bool) -> AppResult<&'static str> {
    let Some(game_ref) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok("not_found"); };
    let mut tx = pool.begin().await?;
    let lock_row: Option<(String,)> = sqlx::query_as("SELECT \"id\" FROM \"games\" WHERE \"id\" = $1 FOR UPDATE")
        .bind(&game_ref.id).fetch_optional(&mut *tx).await?;
    if lock_row.is_none() { return Ok("not_found"); }
    let current: Option<(String,)> = sqlx::query_as("SELECT creator_id FROM games WHERE id = $1")
        .bind(&game_ref.id).fetch_optional(&mut *tx).await?;
    let Some((owner,)) = current else { return Ok("not_found"); };
    if owner != creator_id { return Ok("forbidden"); }

    let mut changed: u64 = 0;
    if denied {
        let res = sqlx::query(
            "INSERT INTO game_denied_players (id, game_id, player_id) VALUES ($1,$2,$3) ON CONFLICT (game_id, player_id) DO NOTHING"
        ).bind(new_uuid()).bind(&game_ref.id).bind(player_id as i32).execute(&mut *tx).await?;
        changed += res.rows_affected();
    } else {
        let res = sqlx::query("DELETE FROM game_denied_players WHERE game_id = $1 AND player_id = $2")
            .bind(&game_ref.id).bind(player_id as i32).execute(&mut *tx).await?;
        changed += res.rows_affected();
    }

    if denied {
        #[derive(sqlx::FromRow)]
        struct PlayerUidRow { user_id: String, uid: String }
        let players: Vec<PlayerUidRow> = sqlx::query_as(
            "SELECT gp.user_id, u.uid FROM game_players gp JOIN users u ON u.id = gp.user_id WHERE gp.game_id = $1"
        ).bind(&game_ref.id).fetch_all(&mut *tx).await?;
        let target_user_ids: Vec<String> = players.into_iter().filter(|p| {
            let u = User { id: p.user_id.clone(), uid: p.uid.clone(), nickname: None, avatar_url: None, sex: None, email: None, device_info: None, vip_level: 0, vip_expire_date: None, created_at: NaiveDateTime::UNIX_EPOCH };
            legacy_user_id_for_user(&u) == player_id
        }).map(|p| p.user_id).collect();
        if target_user_ids.is_empty() {
            tx.commit().await?;
            return Ok(if changed > 0 { "updated" } else { "unchanged" });
        }
        let removed = sqlx::query("DELETE FROM game_players WHERE game_id = $1 AND user_id = ANY($2)")
            .bind(&game_ref.id).bind(&target_user_ids).execute(&mut *tx).await?;
        if removed.rows_affected() > 0 {
            let count = removed.rows_affected() as i32;
            let dec = sqlx::query("UPDATE games SET current_players = current_players - $2 WHERE id = $1 AND current_players >= $2")
                .bind(&game_ref.id).bind(count).execute(&mut *tx).await?;
            if dec.rows_affected() == 0 {
                sqlx::query("UPDATE games SET current_players = 0 WHERE id = $1 AND current_players < $2")
                    .bind(&game_ref.id).bind(count).execute(&mut *tx).await?;
            }
            changed += removed.rows_affected();
        }
    }
    tx.commit().await?;
    Ok(if changed > 0 { "updated" } else { "unchanged" })
}

pub async fn is_player_denied(pool: &PgPool, game_pk: &str, player_id: i64) -> AppResult<bool> {
    let row: Option<(String,)> = sqlx::query_as(
        "SELECT id FROM game_denied_players WHERE game_id = $1 AND player_id = $2 LIMIT 1"
    ).bind(game_pk).bind(player_id as i32).fetch_optional(pool).await?;
    Ok(row.is_some())
}

pub async fn report_host_disconnect(pool: &PgPool, game_identifier: &str, reporter_id: &str) -> AppResult<&'static str> {
    let Some(game_ref) = get_game_by_identifier_ref(pool, game_identifier).await? else { return Ok("not_found"); };
    let mut tx = pool.begin().await?;
    let lock_row: Option<(String,)> = sqlx::query_as("SELECT \"id\" FROM \"games\" WHERE \"id\" = $1 FOR UPDATE")
        .bind(&game_ref.id).fetch_optional(&mut *tx).await?;
    if lock_row.is_none() { return Ok("not_found"); }
    let inserted = sqlx::query(
        "INSERT INTO game_host_reports (id, game_id, user_id) VALUES ($1,$2,$3) ON CONFLICT (game_id, user_id) DO NOTHING"
    ).bind(new_uuid()).bind(&game_ref.id).bind(reporter_id).execute(&mut *tx).await?;
    if inserted.rows_affected() == 0 {
        tx.commit().await?;
        return Ok("unchanged");
    }
    sqlx::query("UPDATE games SET reported_times = reported_times + 1 WHERE id = $1")
        .bind(&game_ref.id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok("updated")
}

// ---------------------------------------------------------------------------
// Payments / shop
// ---------------------------------------------------------------------------

pub async fn get_packages(pool: &PgPool) -> AppResult<Vec<Package>> {
    Ok(sqlx::query_as("SELECT * FROM packages").fetch_all(pool).await?)
}

pub async fn get_vip_packages(pool: &PgPool) -> AppResult<Vec<VipPackage>> {
    Ok(sqlx::query_as("SELECT * FROM vip_packages").fetch_all(pool).await?)
}

pub async fn get_balance(pool: &PgPool, user_id: &str) -> AppResult<(f64, f64, String)> {
    let row: Option<UserBalance> = sqlx::query_as("SELECT * FROM user_balances WHERE user_id = $1")
        .bind(user_id).fetch_optional(pool).await?;
    Ok(match row {
        Some(b) => (b.balance, b.coupon_balance, b.currency),
        None => (0.0, 0.0, "USD".into()),
    })
}

async fn consume_balance(pool: &PgPool, user_id: &str, count: i64, coupon: bool) -> AppResult<f64> {
    if count <= 0 { return Err(AppError::bad_request("Count must be a positive integer")); }
    let col = if coupon { "coupon_balance" } else { "balance" };
    let mut tx = pool.begin().await?;
    let sql = format!("UPDATE user_balances SET {} = {} - $2 WHERE user_id = $1 AND {} >= $2", col, col, col);
    let debit = sqlx::query(&sql).bind(user_id).bind(count as f64).execute(&mut *tx).await?;
    if debit.rows_affected() != 1 {
        let exists: Option<(String,)> = sqlx::query_as("SELECT id FROM user_balances WHERE user_id = $1")
            .bind(user_id).fetch_optional(&mut *tx).await?;
        if exists.is_none() { return Err(AppError::not_found("Balance not found")); }
        return Err(if coupon {
            AppError::new("Insufficient coupon balance", 400, 402)
        } else {
            AppError::new("Insufficient balance", 400, 411)
        });
    }
    let select_sql = format!("SELECT {} FROM user_balances WHERE user_id = $1", col);
    let row: Option<(f64,)> = sqlx::query_as(&select_sql).bind(user_id).fetch_optional(&mut *tx).await?;
    let Some((balance,)) = row else { return Err(AppError::not_found("Balance not found")); };
    tx.commit().await?;
    Ok(balance)
}

pub async fn consume_item(pool: &PgPool, user_id: &str, count: i64) -> AppResult<f64> {
    consume_balance(pool, user_id, count, false).await
}

pub async fn consume_coupon(pool: &PgPool, user_id: &str, count: i64) -> AppResult<f64> {
    consume_balance(pool, user_id, count, true).await
}

pub async fn generate_order(
    pool: &PgPool,
    user_id: &str,
    order_type: &str,
    legacy_props_id: i64,
    props_count: Option<i32>,
    currency: &str,
) -> AppResult<Order> {
    if legacy_props_id <= 0 { return Err(AppError::bad_request("A valid package ID is required")); }
    let packages = get_packages(pool).await?;
    let matches: Vec<Package> = packages.into_iter().filter(|item| {
        let key = first_str_value(&[item.props_id.clone(), Some(item.id.clone()), Some(item.name.clone()), Some("package".into())]);
        stable_legacy_payment_id(&key) == legacy_props_id
    }).collect();
    if matches.is_empty() { return Err(AppError::not_found("Package not found")); }
    if matches.len() > 1 { return Err(AppError::new("Package ID is ambiguous", 409, 409)); }
    let package = &matches[0];
    if !package.price.is_finite() || package.price <= 0.0 {
        return Err(AppError::bad_request("Package price must be greater than zero"));
    }
    let order_id = generate_order_id();
    let order: Order = sqlx::query_as(
        "INSERT INTO orders (id, order_id, user_id, type, price, props_id, count, package_id, currency, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending') RETURNING *"
    )
    .bind(new_uuid()).bind(&order_id).bind(user_id).bind(order_type).bind(package.price)
    .bind(package.props_id.clone().filter(|s| !s.is_empty()))
    .bind(props_count).bind(&package.id).bind(currency)
    .fetch_one(pool).await?;
    Ok(order)
}

pub async fn query_order(pool: &PgPool, order_id: &str, user_id: &str) -> AppResult<Option<Order>> {
    Ok(sqlx::query_as("SELECT * FROM orders WHERE order_id = $1 AND user_id = $2 LIMIT 1")
        .bind(order_id).bind(user_id).fetch_optional(pool).await?)
}

pub struct OrderHistoryFilters {
    pub order_type: Option<String>,
    pub is_finish: Option<bool>,
}

pub async fn get_order_history(pool: &PgPool, user_id: &str, filters: &OrderHistoryFilters, offset: i64, size: i64) -> AppResult<Vec<Order>> {
    let mut qb: QueryBuilder<Postgres> = QueryBuilder::new("SELECT * FROM orders WHERE user_id = ");
    qb.push_bind(user_id.to_string());
    if let Some(t) = &filters.order_type {
        if !t.is_empty() { qb.push(" AND \"type\" = ").push_bind(t.clone()); }
    }
    match filters.is_finish {
        Some(true) => { qb.push(" AND status = 'completed'"); }
        Some(false) => { qb.push(" AND status IN ('pending', 'failed')"); }
        None => {}
    }
    qb.push(" ORDER BY created_at DESC LIMIT ").push_bind(size.max(1)).push(" OFFSET ").push_bind(offset.max(0));
    let orders: Vec<Order> = qb.build_query_as().fetch_all(pool).await?;
    Ok(orders)
}

pub async fn process_payment(pool: &PgPool, user_id: &str, order_id: &str) -> AppResult<f64> {
    let order: Option<Order> = sqlx::query_as("SELECT * FROM orders WHERE order_id = $1")
        .bind(order_id).fetch_optional(pool).await?;
    let Some(order) = order else { return Err(AppError::not_found("Order not found")); };
    if order.user_id != user_id { return Err(AppError::forbidden("Order does not belong to user")); }
    if order.status != "pending" { return Err(AppError::bad_request("Order already processed")); }
    if !order.price.is_finite() || order.price <= 0.0 {
        return Err(AppError::bad_request("Order price must be greater than zero"));
    }
    let mut tx = pool.begin().await?;
    let claimed = sqlx::query("UPDATE orders SET status = 'completed' WHERE order_id = $1 AND user_id = $2 AND status = 'pending'")
        .bind(order_id).bind(user_id).execute(&mut *tx).await?;
    if claimed.rows_affected() != 1 { return Err(AppError::bad_request("Order already processed")); }
    let debit = sqlx::query("UPDATE user_balances SET balance = balance - $2 WHERE user_id = $1 AND balance >= $2")
        .bind(user_id).bind(order.price).execute(&mut *tx).await?;
    if debit.rows_affected() != 1 {
        sqlx::query("UPDATE orders SET status = 'failed' WHERE order_id = $1")
            .bind(order_id).execute(&mut *tx).await?;
        tx.commit().await?;
        return Err(AppError::bad_request("Insufficient balance"));
    }
    let balance: Option<(f64,)> = sqlx::query_as("SELECT balance FROM user_balances WHERE user_id = $1")
        .bind(user_id).fetch_optional(&mut *tx).await?;
    let Some((balance,)) = balance else { return Err(AppError::not_found("Balance not found")); };
    tx.commit().await?;
    Ok(balance)
}

pub async fn purchase_vip_package(pool: &PgPool, user_id: &str, package_id: &str) -> AppResult<NaiveDateTime> {
    let pkg: Option<VipPackage> = sqlx::query_as("SELECT * FROM vip_packages WHERE id = $1")
        .bind(package_id).fetch_optional(pool).await?;
    let Some(pkg) = pkg else { return Err(AppError::not_found("VIP package not found")); };
    if !pkg.price.is_finite() || pkg.price <= 0.0 {
        return Err(AppError::bad_request("VIP package price must be greater than zero"));
    }
    let mut tx = pool.begin().await?;
    let debit = sqlx::query("UPDATE user_balances SET balance = balance - $2 WHERE user_id = $1 AND balance >= $2")
        .bind(user_id).bind(pkg.price).execute(&mut *tx).await?;
    if debit.rows_affected() != 1 { return Err(AppError::bad_request("Insufficient balance")); }
    let user: Option<User> = sqlx::query_as("SELECT * FROM users WHERE id = $1")
        .bind(user_id).fetch_optional(&mut *tx).await?;
    let Some(user) = user else { return Err(AppError::not_found("User not found")); };
    let base = match user.vip_expire_date {
        Some(d) if d > now() => d,
        _ => now(),
    };
    let expiration = base + ChronoDuration::days(pkg.duration as i64);
    sqlx::query("UPDATE users SET vip_level = 1, vip_expire_date = $2 WHERE id = $1")
        .bind(user_id).bind(expiration).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(expiration)
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

pub async fn resolve_legacy_game_id(pool: &PgPool, user_id: Option<&str>, create: bool) -> AppResult<Option<String>> {
    let row: Option<(String,)> = sqlx::query_as("SELECT id FROM games WHERE game_id = 'LEGACY_COMMENTS' LIMIT 1")
        .fetch_optional(pool).await?;
    if let Some((id,)) = row { return Ok(Some(id)); }
    let Some(uid) = user_id else { return Ok(None); };
    if !create { return Ok(None); }
    let id = new_uuid();
    let inserted = sqlx::query(
        "INSERT INTO games (id, game_id, name, creator_id, max_players, current_players, status) VALUES ($1,'LEGACY_COMMENTS','Multiplayer Master Comments',$2,1,0,'waiting') ON CONFLICT (game_id) DO NOTHING"
    ).bind(&id).bind(uid).execute(pool).await;
    match inserted {
        Ok(_) => {}
        Err(e) => return Err(e.into()),
    }
    let row: Option<(String,)> = sqlx::query_as("SELECT id FROM games WHERE game_id = 'LEGACY_COMMENTS' LIMIT 1")
        .fetch_optional(pool).await?;
    Ok(row.map(|(id,)| id))
}

pub async fn resolve_game_internal_id(pool: &PgPool, identifier: &str) -> AppResult<String> {
    match get_game_by_identifier_ref(pool, identifier).await? {
        Some(g) => Ok(g.id),
        None => Err(AppError::not_found("Game not found")),
    }
}

async fn load_comment_replies(pool: &PgPool, comment_id: &str, offset: Option<i64>, limit: Option<i64>) -> AppResult<Vec<CommentReplyRow>> {
    let base = "SELECT r.id, r.comment_id, r.user_id, r.content, r.created_at, \
         u.id AS u_id, u.uid AS u_uid, u.nickname AS u_nickname, u.avatar_url AS u_avatar_url \
         FROM comment_replies r JOIN users u ON u.id = r.user_id WHERE r.comment_id = $1 ORDER BY r.created_at ASC";
    let rows: Vec<CommentReplyRow> = match (offset, limit) {
        (Some(off), Some(lim)) => {
            let sql = format!("{} LIMIT $2 OFFSET $3", base);
            sqlx::query_as(&sql).bind(comment_id).bind(lim).bind(off).fetch_all(pool).await?
        }
        _ => sqlx::query_as(base).bind(comment_id).fetch_all(pool).await?,
    };
    Ok(rows)
}

async fn build_comment_full(pool: &PgPool, comment: CommentRow, replies: Vec<CommentReplyRow>) -> AppResult<CommentFull> {
    let user = get_user_by_id(pool, &comment.user_id).await?
        .unwrap_or(User { id: comment.user_id.clone(), uid: String::new(), nickname: None, avatar_url: None, sex: None, email: None, device_info: None, vip_level: 0, vip_expire_date: None, created_at: NaiveDateTime::UNIX_EPOCH });
    Ok(CommentFull { comment, user, replies })
}

pub async fn get_comments_for_game(pool: &PgPool, game_id: &str, index: i64, page_size: i64) -> AppResult<(Vec<CommentFull>, i64, i64)> {
    let skip = if index <= 0 { 0 } else { index - 1 };
    let page_size = page_size.max(1);
    let comments: Vec<CommentRow> = sqlx::query_as(
        "SELECT * FROM comments WHERE game_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3"
    ).bind(game_id).bind(page_size).bind(skip).fetch_all(pool).await?;
    let total: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM comments WHERE game_id = $1")
        .bind(game_id).fetch_one(pool).await?;
    let mut out = Vec::with_capacity(comments.len());
    for c in comments {
        let replies = load_comment_replies(pool, &c.id, None, None).await?;
        out.push(build_comment_full(pool, c, replies).await?);
    }
    let page = skip / page_size + 1;
    Ok((out, total.0, page))
}

pub async fn resolve_comment_id(pool: &PgPool, identifier: &str) -> AppResult<String> {
    let exact: Option<(String,)> = sqlx::query_as("SELECT id FROM comments WHERE id = $1")
        .bind(identifier).fetch_optional(pool).await?;
    if let Some((id,)) = exact { return Ok(id); }
    let numeric = js_number(&Value::String(identifier.to_string()));
    if numeric.is_finite() && numeric > 0.0 {
        let target = numeric.floor() as i64;
        let candidates: Vec<(String,)> = sqlx::query_as(
            "SELECT id FROM comments ORDER BY created_at DESC LIMIT 1000"
        ).fetch_all(pool).await?;
        if let Some((id,)) = candidates.into_iter().find(|(id,)| legacy_numeric_id(id) == target) {
            return Ok(id);
        }
    }
    Err(AppError::not_found("Comment not found"))
}

pub async fn get_comment_detail(pool: &PgPool, comment_id: &str, index: i64, page_size: i64) -> AppResult<CommentFull> {
    let skip = if index <= 0 { 0 } else { index - 1 };
    let take = (page_size - skip).max(0);
    let internal_id = resolve_comment_id(pool, comment_id).await?;
    let comment: Option<CommentRow> = sqlx::query_as("SELECT * FROM comments WHERE id = $1")
        .bind(&internal_id).fetch_optional(pool).await?;
    let Some(comment) = comment else { return Err(AppError::not_found("Comment not found")); };
    let replies = load_comment_replies(pool, &comment.id, Some(skip), Some(take)).await?;
    build_comment_full(pool, comment, replies).await
}

pub async fn create_comment(pool: &PgPool, user_id: &str, game_id: &str, content: &str) -> AppResult<(CommentRow, User)> {
    let trimmed = content.trim();
    if trimmed.is_empty() { return Err(AppError::bad_request("Comment content cannot be empty")); }
    if content.encode_utf16().count() > 500 { return Err(AppError::bad_request("Comment content too long")); }
    let id = new_uuid();
    let comment: CommentRow = sqlx::query_as(
        "INSERT INTO comments (id, user_id, game_id, content, likes) VALUES ($1,$2,$3,$4,0) RETURNING *"
    ).bind(&id).bind(user_id).bind(game_id).bind(trimmed).fetch_one(pool).await?;
    let user = get_user_by_id(pool, user_id).await?.ok_or_else(|| AppError::not_found("User not found"))?;
    Ok((comment, user))
}

pub async fn create_reply(pool: &PgPool, user_id: &str, comment_identifier: &str, content: &str) -> AppResult<CommentReplyRow> {
    let trimmed = content.trim();
    if trimmed.is_empty() { return Err(AppError::bad_request("Reply content cannot be empty")); }
    if content.encode_utf16().count() > 500 { return Err(AppError::bad_request("Reply content too long")); }
    let internal_comment_id = resolve_comment_id(pool, comment_identifier).await?;
    let comment: Option<(String,)> = sqlx::query_as("SELECT id FROM comments WHERE id = $1")
        .bind(&internal_comment_id).fetch_optional(pool).await?;
    if comment.is_none() { return Err(AppError::not_found("Comment not found")); }
    let id = new_uuid();
    let row: (String, String, String, String, NaiveDateTime) = sqlx::query_as(
        "INSERT INTO comment_replies (id, comment_id, user_id, content) VALUES ($1,$2,$3,$4) RETURNING id, comment_id, user_id, content, created_at"
    ).bind(&id).bind(&internal_comment_id).bind(user_id).bind(trimmed).fetch_one(pool).await?;
    let user = get_user_by_id(pool, user_id).await?.ok_or_else(|| AppError::not_found("User not found"))?;
    Ok(CommentReplyRow {
        id: row.0, comment_id: row.1, user_id: row.2, content: row.3, created_at: row.4,
        u_id: user.id, u_uid: user.uid, u_nickname: user.nickname, u_avatar_url: user.avatar_url,
    })
}

pub async fn like_comment(pool: &PgPool, comment_id: &str) -> AppResult<CommentRow> {
    let comment: Option<CommentRow> = sqlx::query_as("SELECT * FROM comments WHERE id = $1")
        .bind(comment_id).fetch_optional(pool).await?;
    if comment.is_none() { return Err(AppError::not_found("Comment not found")); }
    let updated: CommentRow = sqlx::query_as("UPDATE comments SET likes = likes + 1 WHERE id = $1 RETURNING *")
        .bind(comment_id).fetch_one(pool).await?;
    Ok(updated)
}

pub async fn delete_comment(pool: &PgPool, comment_id: &str, user_id: &str) -> AppResult<()> {
    let comment: Option<CommentRow> = sqlx::query_as("SELECT * FROM comments WHERE id = $1")
        .bind(comment_id).fetch_optional(pool).await?;
    let Some(comment) = comment else { return Err(AppError::not_found("Comment not found")); };
    if comment.user_id != user_id { return Err(AppError::forbidden("Not authorized to delete this comment")); }
    sqlx::query("DELETE FROM comment_replies WHERE comment_id = $1").bind(comment_id).execute(pool).await?;
    sqlx::query("DELETE FROM comments WHERE id = $1").bind(comment_id).execute(pool).await?;
    Ok(())
}

pub async fn delete_reply(pool: &PgPool, reply_id: &str, user_id: &str) -> AppResult<()> {
    let reply: Option<(String, String)> = sqlx::query_as("SELECT id, user_id FROM comment_replies WHERE id = $1")
        .bind(reply_id).fetch_optional(pool).await?;
    let Some((id, owner)) = reply else { return Err(AppError::not_found("Reply not found")); };
    if owner != user_id { return Err(AppError::forbidden("Not authorized to delete this reply")); }
    sqlx::query("DELETE FROM comment_replies WHERE id = $1").bind(&id).execute(pool).await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

pub struct NewFeedback {
    pub user_id: String,
    pub app_type: Option<String>,
    pub feedback_type: Option<String>,
    pub box_id: Option<String>,
    pub nickname: Option<String>,
    pub content: String,
    pub game_version: Option<String>,
    pub product_version: Option<String>,
    pub android_version: Option<String>,
    pub device_name: Option<String>,
    pub email: Option<String>,
    pub country: Option<String>,
    pub language: Option<String>,
    pub network: Option<String>,
    pub imei: Option<String>,
    pub ip: Option<String>,
}

pub async fn create_feedback(pool: &PgPool, data: NewFeedback) -> AppResult<Feedback> {
    if data.content.trim().is_empty() { return Err(AppError::internal("Feedback content is required")); }
    let id = new_uuid();
    let fb: Feedback = sqlx::query_as(
        "INSERT INTO feedbacks (id, user_id, app_type, feedback_type, box_id, nickname, content, game_version, product_version, android_version, device_name, email, country, language, network, imei, ip) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *"
    )
    .bind(&id).bind(&data.user_id).bind(&data.app_type).bind(&data.feedback_type).bind(&data.box_id).bind(&data.nickname)
    .bind(&data.content).bind(&data.game_version).bind(&data.product_version).bind(&data.android_version).bind(&data.device_name)
    .bind(&data.email).bind(&data.country).bind(&data.language).bind(&data.network).bind(&data.imei).bind(&data.ip)
    .fetch_one(pool).await?;
    Ok(fb)
}

pub async fn get_feedback_by_id(pool: &PgPool, feedback_id: &str) -> AppResult<Option<(Feedback, Option<User>)>> {
    let fb: Option<Feedback> = sqlx::query_as("SELECT * FROM feedbacks WHERE id = $1")
        .bind(feedback_id).fetch_optional(pool).await?;
    let Some(fb) = fb else { return Ok(None); };
    let user: Option<User> = sqlx::query_as("SELECT * FROM users WHERE id = $1")
        .bind(&fb.user_id).fetch_optional(pool).await?;
    Ok(Some((fb, user)))
}

pub async fn get_feedbacks_by_user(pool: &PgPool, user_id: &str, page: i64, page_size: i64) -> AppResult<Vec<Feedback>> {
    let skip = (page - 1) * page_size;
    Ok(sqlx::query_as("SELECT * FROM feedbacks WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3")
        .bind(user_id).bind(page_size).bind(skip).fetch_all(pool).await?)
}

pub async fn get_all_feedbacks(pool: &PgPool, page: i64, page_size: i64, feedback_type: Option<&str>, app_type: Option<&str>) -> AppResult<Vec<(Feedback, Option<User>)>> {
    let skip = (page - 1) * page_size;
    let mut qb: QueryBuilder<Postgres> = QueryBuilder::new("SELECT * FROM feedbacks");
    let mut has_where = false;
    if let Some(ft) = feedback_type.filter(|s| !s.is_empty()) {
        qb.push(" WHERE feedback_type = ").push_bind(ft.to_string());
        has_where = true;
    }
    if let Some(at) = app_type.filter(|s| !s.is_empty()) {
        if has_where { qb.push(" AND "); } else { qb.push(" WHERE "); }
        qb.push("app_type = ").push_bind(at.to_string());
    }
    qb.push(" ORDER BY created_at DESC LIMIT ").push_bind(page_size.max(0)).push(" OFFSET ").push_bind(skip.max(0));
    let fbs: Vec<Feedback> = qb.build_query_as().fetch_all(pool).await?;
    let mut out = Vec::with_capacity(fbs.len());
    for fb in fbs {
        let user: Option<User> = sqlx::query_as("SELECT * FROM users WHERE id = $1")
            .bind(&fb.user_id).fetch_optional(pool).await?;
        out.push((fb, user));
    }
    Ok(out)
}
