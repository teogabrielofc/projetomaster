use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Map, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;

use crate::config::Config;
use crate::db;
use crate::handlers_payments_misc::chest_list;
use crate::models::{GameWithCreator, User};
use crate::state::{AppState, FriendPresence};
use crate::util::*;

const PACKET_HANDSHAKE: u8 = 1;
const PACKET_HANDSHAKE_ACK: u8 = 2;
const PACKET_HEARTBEAT: u8 = 3;
const PACKET_DATA: u8 = 4;

const MESSAGE_REQUEST: u8 = 0;
const MESSAGE_NOTIFY: u8 = 1;
const MESSAGE_RESPONSE: u8 = 2;

static SOCKET_ID_SEQ: AtomicU64 = AtomicU64::new(1);

fn encode_varint(value: u32) -> Vec<u8> {
    let mut normalized = value;
    let mut bytes = Vec::new();
    loop {
        let byte = (normalized & 0x7f) as u8;
        normalized >>= 7;
        bytes.push(byte | if normalized > 0 { 0x80 } else { 0 });
        if normalized == 0 { break; }
    }
    bytes
}

fn decode_varint(body: &[u8], offset: usize) -> Result<(u32, usize), String> {
    let mut value: u64 = 0;
    let mut cursor = offset;
    let mut shift: u32 = 0;
    while cursor < body.len() {
        let byte = body[cursor];
        cursor += 1;
        if shift > 28 || (shift == 28 && byte > 0x0f) {
            return Err("Pomelo request ID exceeds uint32".into());
        }
        value += ((byte & 0x7f) as u64) * (1u64 << shift);
        if (byte & 0x80) == 0 {
            return Ok((value as u32, cursor));
        }
        shift += 7;
    }
    Err("Incomplete Pomelo varint".into())
}

fn packet(ptype: u8, body: &[u8]) -> Vec<u8> {
    let len = body.len();
    let mut out = Vec::with_capacity(4 + len);
    out.push(ptype);
    out.push(((len >> 16) & 0xff) as u8);
    out.push(((len >> 8) & 0xff) as u8);
    out.push((len & 0xff) as u8);
    out.extend_from_slice(body);
    out
}

fn parse_payload(payload: &[u8]) -> Result<Map<String, Value>, String> {
    let text = String::from_utf8_lossy(payload);
    let mut value = text.trim_start_matches('\u{0000}').to_string();
    if value.starts_with('\u{0030}') {
        value = value.chars().skip(1).collect();
    }
    if value.trim().is_empty() {
        return Ok(Map::new());
    }
    let parsed: Value = serde_json::from_str(&value).map_err(|e| format!("json error: {}", e))?;
    match parsed {
        Value::String(inner) => {
            let nested: Value = serde_json::from_str(&inner).map_err(|e| format!("json error: {}", e))?;
            match nested {
                Value::Object(m) => Ok(m),
                _ => Ok(Map::new()),
            }
        }
        Value::Object(m) => Ok(m),
        _ => Ok(Map::new()),
    }
}

struct Message {
    id: u32,
    msg_type: u8,
    route: String,
    payload: Map<String, Value>,
}

fn parse_message(body: &[u8]) -> Result<Message, String> {
    if body.is_empty() { return Err("Empty Pomelo message".into()); }
    let flag = body[0];
    let msg_type = (flag >> 1) & 0x07;
    let compressed_route = (flag & 0x01) == 1;
    let mut offset = 1usize;
    let mut id = 0u32;
    if msg_type == MESSAGE_REQUEST || msg_type == MESSAGE_RESPONSE {
        let (value, next) = decode_varint(body, offset)?;
        id = value;
        offset = next;
    }
    let mut route = String::new();
    if msg_type == MESSAGE_REQUEST || msg_type == MESSAGE_NOTIFY || msg_type == 3 {
        if compressed_route {
            if offset + 2 > body.len() { return Err("Incomplete compressed route".into()); }
            let num = ((body[offset] as u16) << 8) | body[offset + 1] as u16;
            route = format!("#{}", num);
            offset += 2;
        } else {
            if offset >= body.len() { return Err("Missing Pomelo route length".into()); }
            let route_len = body[offset] as usize;
            offset += 1;
            if offset + route_len > body.len() { return Err("Incomplete Pomelo route".into()); }
            route = String::from_utf8_lossy(&body[offset..offset + route_len]).to_string();
            offset += route_len;
        }
    }
    let payload = parse_payload(&body[offset..])?;
    Ok(Message { id, msg_type, route, payload })
}

fn response_ok(extra: Map<String, Value>) -> Value {
    let mut obj = Map::new();
    obj.insert("code".into(), json!(200));
    obj.insert("desc".into(), json!("success"));
    for (k, v) in extra { obj.insert(k, v); }
    Value::Object(obj)
}

fn ok_obj(pairs: Vec<(&str, Value)>) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs { m.insert(k.to_string(), v); }
    response_ok(m)
}

fn err_body(code: i64, desc: &str, extra: Vec<(&str, Value)>) -> Value {
    let mut m = Map::new();
    m.insert("code".into(), json!(code));
    m.insert("desc".into(), json!(desc));
    for (k, v) in extra { m.insert(k.to_string(), v); }
    Value::Object(m)
}

fn is_json_number(v: &Value) -> bool { matches!(v, Value::Number(_)) }

fn number_safe_int(v: &Value) -> Option<i64> {
    if !is_json_number(v) { return None; }
    let n = js_number(v);
    if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 { Some(n as i64) } else { None }
}

fn num_to_json(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

fn parse_legacy_creator_ids(value: Option<&Value>) -> Vec<i64> {
    let Some(Value::String(s)) = value else { return Vec::new(); };
    if s.encode_utf16().count() > 2048 { return Vec::new(); }
    let mut out: Vec<i64> = Vec::new();
    for part in s.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() || trimmed.len() > 9 || !trimmed.chars().all(|c| c.is_ascii_digit()) { continue; }
        if let Ok(id) = trimmed.parse::<i64>() {
            if id > 0 && !out.contains(&id) { out.push(id); }
        }
    }
    out
}

fn parse_room_player_ids(value: Option<&Value>) -> Option<Vec<i64>> {
    let Some(Value::String(s)) = value else { return None; };
    if s.encode_utf16().count() > 2048 { return None; }
    if s.is_empty() { return Some(Vec::new()); }
    let mut ids: Vec<i64> = Vec::new();
    for part in s.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() || trimmed.len() > 10 || !trimmed.chars().all(|c| c.is_ascii_digit()) { return None; }
        let player_id = trimmed.parse::<i64>().ok()?;
        if player_id < 1 || player_id > 2_147_483_647 { return None; }
        if !ids.contains(&player_id) { ids.push(player_id); }
    }
    Some(ids)
}

fn pick_nullish<'a>(map: &'a Map<String, Value>, keys: &[&str]) -> Option<&'a Value> {
    for k in keys {
        if let Some(v) = map.get(*k) {
            if !v.is_null() { return Some(v); }
        }
    }
    None
}

fn legacy_vip_info(_user: &User) -> Value {
    json!({
        "expireDay": FREE_VIP_DAYS,
        "vipExpireDate": free_vip_expire_date(),
        "vipIsExpire": false,
        "vipLevel": FREE_VIP_LEVEL
    })
}

fn push_mini_game_mode(modes: &mut Vec<i64>, raw: &str) {
    for part in raw.split(',') {
        if let Ok(mode) = part.trim().parse::<i64>() {
            if mode > 0 && !modes.contains(&mode) {
                modes.push(mode);
            }
        }
    }
}

fn requested_mini_game_modes(payload: &Map<String, Value>) -> Vec<i64> {
    let mut modes = Vec::new();
    match payload.get("gameMode") {
        Some(Value::String(s)) => push_mini_game_mode(&mut modes, s),
        Some(Value::Number(n)) => {
            if let Some(mode) = n.as_i64() {
                if mode > 0 { modes.push(mode); }
            }
        }
        Some(Value::Array(items)) => {
            for item in items {
                match item {
                    Value::String(s) => push_mini_game_mode(&mut modes, s),
                    Value::Number(n) => {
                        if let Some(mode) = n.as_i64() {
                            if mode > 0 && !modes.contains(&mode) { modes.push(mode); }
                        }
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
    if modes.is_empty() {
        modes = vec![9, 10, 11, 12, 13];
    }
    modes
}

fn mini_game_privilege_data(payload: &Map<String, Value>) -> Vec<Value> {
    requested_mini_game_modes(payload)
        .into_iter()
        .map(|mode| json!({
            // The APK parses this id with Integer.valueOf/getId(); keep it numeric.
            "id": mode.to_string(),
            "gameMode": mode,
            "privilege": true,
            "price": 0,
            "discount": 0,
            "googleId": "",
            "googleName": "",
            "googlePrice": "0",
            "googleStatus": ""
        }))
        .collect()
}

struct ConnState {
    id: u64,
    pool: sqlx::PgPool,
    config: Config,
    presence: FriendPresence,
    closed: Arc<AtomicBool>,
    remote_ip: String,
    local_port: u16,
    handshake: bool,
    pomelo_uid: Option<f64>,
    pomelo_user: Option<User>,
    pomelo_session_id: Option<String>,
}

async fn find_user_for_socket(conn: &mut ConnState, payload: &Map<String, Value>) -> Result<User, crate::error::AppError> {
    let token = text_of(payload, &["token", "accessToken", "mcboxKey"]);
    let mut user: Option<User> = None;

    if !token.is_empty() {
        if let Some((session, session_user)) = db::get_valid_session_by_credential(&conn.pool, &token).await? {
            conn.pomelo_session_id = Some(session.id.clone());
            conn.presence.track(conn.id, &session_user.id, &session.id, &conn.closed);
            user = Some(session_user);
        }
        if let Some(u) = user.clone() {
            let uid = legacy_user_id_for_user(&u);
            conn.pomelo_user = Some(u.clone());
            conn.pomelo_uid = Some(uid as f64);
            return Ok(u);
        }
        user = db::get_user_by_session_token(&conn.pool, &token).await?;
        if user.is_none() {
            user = db::get_user_by_mcbox_key(&conn.pool, &token).await?;
        }
    }

    if let Some(existing) = conn.pomelo_user.clone() {
        return Ok(existing);
    }

    if user.is_none() {
        if let Some(uid) = conn.pomelo_uid {
            user = db::get_user_by_legacy_id(&conn.pool, &num_to_json(uid)).await?;
        }
    }
    if user.is_none() {
        if let Some(uid_val) = payload.get("uid") {
            user = db::get_user_by_legacy_id(&conn.pool, uid_val).await?;
        }
    }
    let user = match user {
        Some(u) => u,
        None => {
            let suffix = match conn.pomelo_uid {
                Some(uid) if uid != 0.0 => js_num_to_string(uid),
                _ => now_millis().to_string(),
            };
            db::create_user(&conn.pool, db::NewUser {
                uid: None, nickname: None, avatar_url: None, sex: None, email: None,
                device_info: Some(format!("pomelo_{}", suffix)),
            }).await?
        }
    };
    let uid = legacy_user_id_for_user(&user);
    conn.pomelo_user = Some(user.clone());
    conn.pomelo_uid = Some(uid as f64);
    Ok(user)
}

async fn get_authenticated_socket_user(conn: &mut ConnState, payload: &Map<String, Value>) -> Result<Option<User>, crate::error::AppError> {
    let credential = text_of(payload, &["token", "accessToken", "mcboxKey"]);
    let mut session_id = conn.pomelo_session_id.clone();
    if !credential.is_empty() {
        match db::get_valid_session_by_credential(&conn.pool, &credential).await? {
            Some((session, _)) => session_id = Some(session.id),
            None => return Ok(None),
        }
    }
    let Some(session_id) = session_id else { return Ok(None); };
    let user = db::get_user_by_valid_session_id(&conn.pool, &session_id).await?;
    let Some(user) = user else {
        if conn.pomelo_session_id.as_deref() == Some(session_id.as_str()) {
            conn.presence.untrack(conn.id);
            conn.pomelo_session_id = None;
        }
        return Ok(None);
    };
    conn.pomelo_session_id = Some(session_id.clone());
    conn.pomelo_user = Some(user.clone());
    conn.pomelo_uid = Some(legacy_user_id_for_user(&user) as f64);
    conn.presence.track(conn.id, &user.id, &session_id, &conn.closed);
    Ok(Some(user))
}

async fn issue_room_token(conn: &mut ConnState, payload: &Map<String, Value>) -> Result<Value, crate::error::AppError> {
    let user = get_authenticated_socket_user(conn, &Map::new()).await?;
    let session_id = conn.pomelo_session_id.clone();
    let session = match &session_id {
        Some(sid) => db::get_valid_session_by_id(&conn.pool, sid).await?.map(|(s, _)| s),
        None => None,
    };
    let (Some(user), Some(session)) = (user, session) else {
        return Ok(err_body(401, "authentication_required", vec![("authToken", json!(""))]));
    };
    if session.user_id != user.id {
        return Ok(err_body(401, "authentication_required", vec![("authToken", json!(""))]));
    }
    let requested = payload.get("userId").map(js_number).unwrap_or(f64::NAN);
    if !(requested.is_finite() && requested.fract() == 0.0 && requested.abs() <= 9_007_199_254_740_991.0 && requested == legacy_user_id_for_user(&user) as f64) {
        return Ok(err_body(403, "user_id_mismatch", vec![("authToken", json!(""))]));
    }
    match issue_room_auth_token(&user.id, &session.id, &session.expires_at, &conn.config.room_auth_token_secret, now_naive()) {
        Ok(token) => Ok(ok_obj(vec![("authToken", json!(token))])),
        Err(_) => {
            tracing::error!(route = "lobby.lobbyHandler.returnToken", "Pomelo room token issuance unavailable");
            Ok(err_body(503, "room_auth_unavailable", vec![("authToken", json!(""))]))
        }
    }
}

enum RoomAuthResult {
    Authorized(User),
    Denied(i64, String),
}

async fn resolve_room_token_user(conn: &mut ConnState, payload: &Map<String, Value>) -> Result<RoomAuthResult, crate::error::AppError> {
    let auth_token = text_of(payload, &["authToken"]);
    if auth_token.is_empty() { return Ok(RoomAuthResult::Denied(401, "authentication_required".into())); }
    let claims = match verify_room_auth_token(&auth_token, &conn.config.room_auth_token_secret, now_naive()) {
        Ok(c) => c,
        Err(_) => return Ok(RoomAuthResult::Denied(401, "invalid_room_auth_token".into())),
    };
    let user = get_authenticated_socket_user(conn, &Map::new()).await?;
    let active_session_id = conn.pomelo_session_id.clone();
    let (Some(user), Some(active_session_id)) = (user, active_session_id) else {
        return Ok(RoomAuthResult::Denied(401, "authentication_required".into()));
    };
    let session = db::get_valid_session_by_id(&conn.pool, &claims.sid).await?.map(|(s, _)| s);
    let Some(session) = session else {
        return Ok(RoomAuthResult::Denied(401, "invalid_room_auth_token".into()));
    };
    if claims.sid != active_session_id || claims.sub != user.id || session.user_id != user.id {
        return Ok(RoomAuthResult::Denied(403, "room_auth_forbidden".into()));
    }
    Ok(RoomAuthResult::Authorized(user))
}

async fn create_room(conn: &mut ConnState, payload: &Map<String, Value>) -> Result<Value, crate::error::AppError> {
    let user = match resolve_room_token_user(conn, payload).await? {
        RoomAuthResult::Authorized(u) => u,
        RoomAuthResult::Denied(code, desc) => {
            tracing::warn!(code, desc = %desc, "create_room denied");
            return Ok(err_body(code, &desc, vec![]));
        }
    };
    let locked: i64 = match payload.get("locked") {
        None => 0,
        Some(v) => match number_safe_int(v) {
            Some(n) if n == 0 || n == 1 => n,
            // The APK's GameConfigParams constructor initializes locked to -1
            // ("unspecified") when the user did not lock the room on creation.
            Some(-1) => 0,
            _ => {
                tracing::warn!(value = ?payload.get("locked"), "invalid_lock_flag");
                return Ok(err_body(400, "invalid_lock_flag", vec![]));
            }
        },
    };
    let name = text_or(payload, &["name", "roomName"], "Minecraft Server");
    let map = text_of(payload, &["gameMap", "game_map", "map"]);
    let game_version = text_of(payload, &["gameVer", "game_ver"]);
    let max_players_raw = numeric_or(payload, &["maxPlayers", "max_players"], 10.0);
    let max_players = max_players_raw.floor().max(1.0).min(2_147_483_647.0) as i32;
    let mode = text_or(payload, &["newGameMode", "gameMode", "game_mode"], "1");
    let password = text_of(payload, &["password"]);
    let default_fallback = conn.config.game_server_host.clone().unwrap_or_else(|| "127.0.0.1".into());
    let room_host = resolve_room_host(&conn.remote_ip, conn.config.game_room_host.as_deref(), &default_fallback);
    let room_port = conn.config.game_room_port as i32;

    let game = db::create_game(&conn.pool, db::NewGame {
        name: name.clone(),
        creator_id: user.id.clone(),
        game_mode: Some(mode),
        game_ver: if game_version.is_empty() { None } else { Some(game_version) },
        game_map: Some(map),
        max_players: Some(max_players),
        locked: Some(locked as i32),
        locked_player_ids: Some(Vec::new()),
        password: if !password.is_empty() && password != "null" { Some(password) } else { None },
        ip: Some(room_host.clone()),
        port: Some(room_port),
        udp_ip: Some(room_host.clone()),
        udp_port: Some(room_port),
    }).await?;
    let joined = db::join_game(&conn.pool, &game.game_id, &user.id, "host").await?;
    let game_id = legacy_public_game_id(&game);
    tracing::info!(route = "lobby.lobbyHandler.gameCreatedV2", game_id, game_key = %game.game_id, user_id = %user.id, name = %name, "Pomelo created room");
    let udp_ip = joined.game.udp_ip.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| room_host.clone());
    let udp_port = joined.game.udp_port.filter(|p| *p != 0).unwrap_or(room_port);
    Ok(ok_obj(vec![
        ("gameId", json!(game_id)),
        ("serverKey", json!(game.game_id)),
        ("udpIp", json!(udp_ip)),
        ("udpPort", json!(udp_port)),
        ("like", json!(0)),
        ("likeRank", json!("")),
        ("reportedTimes", json!("")),
    ]))
}

async fn join_room(conn: &mut ConnState, payload: &Map<String, Value>) -> Result<Value, crate::error::AppError> {
    let user = match resolve_room_token_user(conn, payload).await? {
        RoomAuthResult::Authorized(u) => u,
        RoomAuthResult::Denied(code, desc) => return Ok(err_body(code, &desc, vec![
            ("available", json!(false)), ("online", json!(false)), ("match", json!(false)),
            ("deny", json!(false)), ("full", json!(false)),
        ])),
    };
    let game_identifier = text_of(payload, &["gameId", "game_id", "id"]);
    let game = db::get_game_full_by_identifier(&conn.pool, &game_identifier).await?;
    let Some(game) = game else {
        return Ok(ok_obj(vec![
            ("available", json!(false)), ("online", json!(false)), ("match", json!(false)),
            ("deny", json!(false)), ("full", json!(false)),
        ]));
    };
    if db::is_player_denied(&conn.pool, &game.game.id, legacy_user_id_for_user(&user)).await? {
        return Ok(ok_obj(vec![
            ("available", json!(true)), ("online", json!(true)), ("match", json!(false)),
            ("deny", json!(true)), ("full", json!(false)),
        ]));
    }
    let full = game.game.current_players >= game.game.max_players;
    let already_joined = game.players.iter().any(|p| p.user_id == user.id);
    if full && !already_joined {
        return Ok(ok_obj(vec![
            ("available", json!(true)), ("online", json!(true)), ("match", json!(false)),
            ("deny", json!(false)), ("full", json!(true)),
        ]));
    }
    match db::join_game(&conn.pool, &game_identifier, &user.id, "player").await {
        Ok(_) => Ok(ok_obj(vec![
            ("available", json!(true)), ("online", json!(true)), ("match", json!(true)),
            ("deny", json!(false)), ("full", json!(false)),
        ])),
        Err(e) => {
            tracing::warn!(game_identifier = %game_identifier, error = %e, "Pomelo join room rejected");
            Ok(ok_obj(vec![
                ("available", json!(true)), ("online", json!(true)), ("match", json!(false)),
                ("deny", json!(true)), ("full", json!(false)),
            ]))
        }
    }
}

fn env_port_like() -> f64 {
    for name in ["GAME_SERVER_PORT", "POMELO_PORT", "PORT"] {
        if let Ok(v) = std::env::var(name) {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return trimmed.parse::<f64>().unwrap_or(f64::NAN);
            }
        }
    }
    3000.0
}

fn valid_port(value: f64) -> bool {
    value.is_finite() && value.fract() == 0.0 && value > 0.0 && value <= 65535.0
}

async fn handle_route(conn: &mut ConnState, route: &str, payload: &Map<String, Value>) -> Result<Value, crate::error::AppError> {
    match route {
        "gate.gateHandler.queryEntry" => {
            let n = numeric_of(payload, &["uid"]);
            if n != 0.0 && n.is_finite() {
                conn.pomelo_uid = Some(n);
            }
            let public_host = env_nonempty("GAME_SERVER_HOST")
                .or_else(|| env_nonempty("GAME_ROOM_HOST"))
                .unwrap_or_else(|| "127.0.0.1".into());
            Ok(ok_obj(vec![
                ("host", json!(public_host)),
                ("port", json!(conn.config.pomelo_port)),
                ("key", json!(generate_mcbox_key())),
            ]))
        }
        "connector.entryHandler.entry" | "connector.entryHandler.entryV2" => {
            let user = find_user_for_socket(conn, payload).await?;
            let uid = match conn.pomelo_uid {
                Some(v) if v.is_finite() => v,
                _ => legacy_user_id_for_user(&user) as f64,
            };
            Ok(ok_obj(vec![
                ("uid", num_to_json(uid)),
                ("key", json!(generate_mcbox_key())),
            ]))
        }
        "lobby.lobbyHandler.changeServer" => {
            let credential = text_of(payload, &["token", "accessToken", "mcboxKey"]);
            let has_auth_context = !credential.is_empty() || conn.pomelo_session_id.is_some();
            let user = if has_auth_context {
                get_authenticated_socket_user(conn, payload).await?
            } else {
                None
            };
            if has_auth_context && user.is_none() {
                return Ok(err_body(401, "authentication_required", vec![]));
            }
            let mut identity: Option<(i64, String)> = None;
            if let Some(user) = &user {
                let Some(uid_val) = payload.get("userId") else {
                    return Ok(err_body(400, "invalid_user_id", vec![]));
                };
                if !matches!(uid_val, Value::Number(_) | Value::String(_)) {
                    return Ok(err_body(400, "invalid_user_id", vec![]));
                }
                let requested = js_number(uid_val);
                if !(requested.is_finite() && requested.fract() == 0.0 && requested >= 1.0 && requested.abs() <= 9_007_199_254_740_991.0) {
                    return Ok(err_body(400, "invalid_user_id", vec![]));
                }
                let uid = legacy_user_id_for_user(user);
                if requested != uid as f64 {
                    return Ok(err_body(403, "user_id_mismatch", vec![]));
                }
                let session_id = conn.pomelo_session_id.clone();
                let session = match &session_id {
                    Some(sid) => db::get_valid_session_by_id(&conn.pool, sid).await?.map(|(s, _)| s),
                    None => None,
                };
                let Some(session) = session else {
                    return Ok(err_body(401, "authentication_required", vec![]));
                };
                if session.user_id != user.id {
                    return Ok(err_body(401, "authentication_required", vec![]));
                }
                let session_token = if !credential.is_empty() {
                    credential.clone()
                } else if let Some(t) = session.token.clone().filter(|s| !s.is_empty()) {
                    t
                } else if let Some(k) = session.mcbox_key.clone().filter(|s| !s.is_empty()) {
                    k
                } else {
                    return Ok(err_body(401, "session_credential_unavailable", vec![]));
                };
                identity = Some((uid, session_token));
            }
            let public_host = env_nonempty("GAME_SERVER_HOST")
                .or_else(|| env_nonempty("GAME_ROOM_HOST"))
                .unwrap_or_else(|| "127.0.0.1".into());
            let gate_ip = env_nonempty("GAME_SERVER_HOST").unwrap_or_else(|| public_host.clone());
            let gate_port = env_port_like();
            let port = conn.local_port as f64;
            if gate_ip.trim().is_empty() || public_host.trim().is_empty() || !valid_port(gate_port) || !valid_port(port) {
                return Ok(err_body(503, "server_address_unavailable", vec![]));
            }
            let mut fields: Vec<(&str, Value)> = vec![
                ("gateIp", json!(gate_ip)),
                ("gatePort", json!(gate_port as i64)),
                ("host", json!(public_host)),
                ("port", json!(port as i64)),
            ];
            if let Some((uid, token)) = identity {
                fields.push(("uid", json!(uid)));
                fields.push(("token", json!(token)));
            }
            Ok(ok_obj(fields))
        }
        "relation.relationHandler.getUserVipInfo" | "relation.relationHandler.getUserAllVipInfo" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![]));
            };
            let Some(uid_val) = payload.get("userId") else {
                return Ok(err_body(400, "invalid_user_id", vec![]));
            };
            if !matches!(uid_val, Value::Number(_) | Value::String(_)) {
                return Ok(err_body(400, "invalid_user_id", vec![]));
            }
            let requested = js_number(uid_val);
            if !(requested.is_finite() && requested.fract() == 0.0 && requested >= 1.0 && requested.abs() <= 9_007_199_254_740_991.0) {
                return Ok(err_body(400, "invalid_user_id", vec![]));
            }
            if requested != legacy_user_id_for_user(&user) as f64 {
                return Ok(err_body(403, "user_id_mismatch", vec![]));
            }
            let vip = legacy_vip_info(&user);
            if route == "relation.relationHandler.getUserAllVipInfo" {
                let item = json!({
                    "vipExpireDate": vip.get("vipExpireDate").cloned().unwrap_or(json!("")),
                    "vipIsExpire": vip.get("vipIsExpire").cloned().unwrap_or(json!(true)),
                    "vipLevel": vip.get("vipLevel").cloned().unwrap_or(json!(0)),
                });
                return Ok(ok_obj(vec![("data", json!([item]))]));
            }
            Ok(ok_obj(vec![("data", vip)]))
        }
        "lobby.lobbyHandler.marketItemList" => {
            Ok(ok_obj(vec![("marketItemList", chest_list())]))
        }
        "lobby.lobbyHandler.miniGamePrivilege" => {
            Ok(ok_obj(vec![("data", Value::Array(mini_game_privilege_data(payload)))]))
        }
        "lobby.lobbyHandler.market4DSkinList"
        | "lobby.lobbyHandler.packageInsideGameList"
        | "lobby.miniGameHandler.gameSkills" => {
            Ok(ok_obj(vec![("data", json!([]))]))
        }
        "lobby.lobbyHandler.returnToken" => issue_room_token(conn, payload).await,
        "lobby.lobbyHandler.gameCreated" | "lobby.lobbyHandler.gameCreatedV2" => create_room(conn, payload).await,
        "lobby.lobbyHandler.joinGame" | "lobby.lobbyHandler.joinGameV2" => join_room(conn, payload).await,
        "lobby.lobbyHandler.gameDestoryed" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![("deleted", json!(false))]));
            };
            let game_identifier = text_of(payload, &["gameId", "game_id", "id"]);
            let deleted = db::delete_game_if_creator(&conn.pool, &game_identifier, &user.id).await?;
            if !deleted {
                return Ok(err_body(403, "forbidden", vec![("deleted", json!(false))]));
            }
            Ok(ok_obj(vec![("deleted", json!(true))]))
        }
        "lobby.lobbyHandler.lockGame" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![("updated", json!(false))]));
            };
            let Some(raw_game_id) = pick_nullish(payload, &["gameId", "gameid", "game_id", "id"]) else {
                return Ok(err_body(400, "invalid_game_id", vec![("updated", json!(false))]));
            };
            let raw = match number_safe_int(raw_game_id) {
                Some(n) if (1..=2_147_483_647).contains(&n) => n,
                _ => return Ok(err_body(400, "invalid_game_id", vec![("updated", json!(false))])),
            };
            let locked = match payload.get("lock").and_then(number_safe_int) {
                Some(n) if n == 0 || n == 1 => n,
                _ => return Ok(err_body(400, "invalid_lock_flag", vec![("updated", json!(false))])),
            };
            let player_ids = match parse_room_player_ids(payload.get("playerIds")) {
                Some(ids) => ids,
                None => return Ok(err_body(400, "invalid_player_ids", vec![("updated", json!(false))])),
            };
            let result = db::update_game_lock_if_creator(&conn.pool, &raw.to_string(), &user.id, locked as i32, &player_ids).await?;
            if result == "not_found" {
                return Ok(err_body(404, "game_not_found", vec![("updated", json!(false))]));
            }
            if result == "forbidden" {
                return Ok(err_body(403, "forbidden", vec![("updated", json!(false))]));
            }
            Ok(ok_obj(vec![("updated", json!(true))]))
        }
        "lobby.lobbyHandler.kickPlayer" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![("updated", json!(false))]));
            };
            let game_identifier = text_of(payload, &["gameId", "gameid", "game_id", "id"]);
            if game_identifier.is_empty() {
                return Ok(err_body(400, "invalid_game_id", vec![("updated", json!(false))]));
            }
            let player_id = match payload.get("playerId").and_then(number_safe_int) {
                Some(n) if (1..=2_147_483_647).contains(&n) => n,
                _ => return Ok(err_body(400, "invalid_player_id", vec![("updated", json!(false))])),
            };
            let deny = match payload.get("deny") {
                Some(Value::Number(n)) => match n.as_f64() {
                    Some(v) if v == 0.0 || v == 1.0 => v as i64,
                    _ => return Ok(err_body(400, "invalid_deny_flag", vec![("updated", json!(false))])),
                },
                _ => return Ok(err_body(400, "invalid_deny_flag", vec![("updated", json!(false))])),
            };
            let result = db::set_game_player_denied(&conn.pool, &game_identifier, &user.id, player_id, deny == 1).await?;
            if result == "not_found" {
                return Ok(err_body(404, "game_not_found", vec![("updated", json!(false))]));
            }
            if result == "forbidden" {
                return Ok(err_body(403, "forbidden", vec![("updated", json!(false))]));
            }
            Ok(ok_obj(vec![("updated", json!(result == "updated"))]))
        }
        "lobby.lobbyHandler.reportBadHost" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![("reported", json!(false))]));
            };
            let game_identifier = text_of(payload, &["gameId", "game_id", "id"]);
            if game_identifier.is_empty() {
                return Ok(err_body(400, "invalid_game_id", vec![("reported", json!(false))]));
            }
            let player_id = match payload.get("playerId").and_then(number_safe_int) {
                Some(n) if (1..=2_147_483_647).contains(&n) => n,
                _ => return Ok(err_body(400, "invalid_player_id", vec![("reported", json!(false))])),
            };
            if player_id != legacy_user_id_for_user(&user) {
                return Ok(err_body(403, "player_id_mismatch", vec![("reported", json!(false))]));
            }
            let result = db::report_host_disconnect(&conn.pool, &game_identifier, &user.id).await?;
            if result == "not_found" {
                return Ok(err_body(404, "game_not_found", vec![("reported", json!(false))]));
            }
            Ok(ok_obj(vec![("reported", json!(true)), ("updated", json!(result == "updated"))]))
        }
        "lobby.lobbyHandler.gameList" => {
            let requested_ver = text_of(payload, &["gameVer", "game_ver"]);
            let filters = db::GameListFilters {
                game_mode: Some(json!(text_of(payload, &["gameMode", "game_mode"]))),
                game_ver: Some(json!(requested_ver.clone())),
                keyword: None,
                app_ver_code: Some(json!(text_of(payload, &["appVersionCode", "app_ver_code"]))),
                status: None,
                offset: payload.get("offset").cloned(),
                size: payload.get("size").cloned(),
            };
            let games = db::list_games(&conn.pool, &filters).await?;
            let infos: Vec<Value> = games.iter()
                .map(|g| build_legacy_game_info(&g.game, g.creator.as_ref(), &requested_ver))
                .collect();
            Ok(ok_obj(vec![("games", Value::Array(infos))]))
        }
        "lobby.lobbyHandler.search" => {
            let keyword = match payload.get("keyword") {
                Some(Value::String(s)) => s.trim().to_string(),
                _ => String::new(),
            };
            let games: Vec<GameWithCreator> = if !keyword.is_empty() && keyword.encode_utf16().count() <= 128 {
                let filters = db::GameListFilters {
                    game_mode: None,
                    game_ver: None,
                    keyword: Some(Value::String(keyword)),
                    app_ver_code: None,
                    status: None,
                    offset: payload.get("offset").cloned(),
                    size: Some(json!(10)),
                };
                db::list_games(&conn.pool, &filters).await?
            } else {
                Vec::new()
            };
            let infos: Vec<Value> = games.iter()
                .map(|g| build_legacy_game_info(&g.game, g.creator.as_ref(), ""))
                .collect();
            Ok(ok_obj(vec![("games", Value::Array(infos))]))
        }
        "lobby.lobbyHandler.gameByCreatorIds" | "lobby.lobbyHandler.searchGameFromAllNet" => {
            let creator_ids = parse_legacy_creator_ids(payload.get("creatorIds"));
            let games = db::list_games_by_creator_ids(&conn.pool, &creator_ids).await?;
            let infos: Vec<Value> = games.iter()
                .map(|g| build_legacy_game_info(&g.game, g.creator.as_ref(), ""))
                .collect();
            Ok(ok_obj(vec![("games", Value::Array(infos))]))
        }
        "lobby.lobbyHandler.playerList" => {
            let game = db::get_game_full_by_identifier(&conn.pool, &text_of(payload, &["gameId", "game_id", "id"])).await?;
            let mut players = Vec::new();
            if let Some(game) = game {
                for player in &game.players {
                    let user = player.player_user();
                    players.push(json!({
                        "appVer": 0,
                        "clientId": "",
                        "gameName": "",
                        "id": legacy_user_id_for_user(&user),
                        "joinTime": player.joined_at.and_utc().timestamp_millis(),
                        "micStatus": 0,
                        "name": "",
                        "nickName": user.nickname.clone().unwrap_or_default(),
                        "reportedTimes": 0,
                        "vipIsExpire": true,
                        "vipLevel": 0
                    }));
                }
            }
            Ok(ok_obj(vec![("players", Value::Array(players))]))
        }
        "lobby.lobbyHandler.updatePlayerNum" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![("updated", json!(false))]));
            };
            let Some(player_count) = payload.get("playerNum").and_then(number_safe_int).filter(|n| *n >= 0) else {
                return Ok(err_body(400, "invalid_player_count", vec![("updated", json!(false))]));
            };
            let game_identifier = text_of(payload, &["gameId", "game_id", "id"]);
            if game_identifier.is_empty() {
                return Ok(err_body(400, "invalid_game_id", vec![("updated", json!(false))]));
            }
            let result = db::update_player_count_if_creator(&conn.pool, &game_identifier, &user.id, player_count).await?;
            if result == "not_found" {
                return Ok(err_body(404, "game_not_found", vec![("updated", json!(false))]));
            }
            if result == "forbidden" {
                return Ok(err_body(403, "forbidden", vec![("updated", json!(false))]));
            }
            if result == "capacity_exceeded" {
                return Ok(err_body(400, "player_count_exceeds_capacity", vec![("updated", json!(false))]));
            }
            Ok(ok_obj(vec![("updated", json!(true))]))
        }
        "lobby.lobbyHandler.gameHostStatus" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![("updated", json!(false))]));
            };
            let game_id = text_of(payload, &["gameid", "gameId", "game_id", "id"]);
            if game_id.is_empty() {
                return Ok(err_body(400, "invalid_game_id", vec![("updated", json!(false))]));
            }
            let error_count = match payload.get("errcnt").and_then(number_safe_int) {
                Some(n) if (0..=2_147_483_647).contains(&n) => n,
                _ => return Ok(err_body(400, "invalid_error_count", vec![("updated", json!(false))])),
            };
            let result = db::update_game_error_count_if_creator(&conn.pool, &game_id, &user.id, error_count as i32).await?;
            if result == "not_found" {
                return Ok(err_body(404, "game_not_found", vec![("updated", json!(false))]));
            }
            if result == "forbidden" {
                return Ok(err_body(403, "forbidden", vec![("updated", json!(false))]));
            }
            Ok(ok_obj(vec![("updated", json!(true))]))
        }
        "lobby.lobbyHandler.playerIn" | "lobby.lobbyHandler.playerOut" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![("updated", json!(false))]));
            };
            let player_id = match payload.get("playerId").and_then(number_safe_int) {
                Some(n) if n >= 1 => n,
                _ => return Ok(err_body(400, "invalid_player_id", vec![("updated", json!(false))])),
            };
            if player_id != legacy_user_id_for_user(&user) {
                return Ok(err_body(403, "player_id_mismatch", vec![("updated", json!(false))]));
            }
            let game_id = text_of(payload, &["gameId", "game_id", "id"]);
            if game_id.is_empty() {
                return Ok(err_body(400, "invalid_game_id", vec![("updated", json!(false))]));
            }
            if route == "lobby.lobbyHandler.playerIn" {
                let result = db::mark_player_in_game(&conn.pool, &game_id, &user.id).await?;
                if result == "not_found" {
                    return Ok(err_body(404, "game_not_found", vec![("updated", json!(false))]));
                }
                if result == "not_member" {
                    return Ok(err_body(403, "game_membership_required", vec![("updated", json!(false))]));
                }
                return Ok(ok_obj(vec![("updated", json!(true))]));
            }
            let result = db::report_player_out(&conn.pool, &game_id, &user.id).await?;
            if result == "not_found" {
                return Ok(err_body(404, "game_not_found", vec![("updated", json!(false))]));
            }
            Ok(ok_obj(vec![("updated", json!(result == "updated"))]))
        }
        "lobby.lobbyHandler.queryGameById" => {
            let requested_ver = text_of(payload, &["gameVer", "game_ver"]);
            let game = db::get_game_full_by_identifier(&conn.pool, &text_of(payload, &["gameId", "game_id", "id"])).await?;
            let info = game.as_ref().map(|g| build_legacy_game_info(&g.game, g.creator.as_ref(), &requested_ver));
            let games = match &info { Some(v) => json!([v]), None => json!([]) };
            let game_val = match &info { Some(v) => v.clone(), None => Value::Null };
            Ok(ok_obj(vec![("game", game_val), ("games", games)]))
        }
        "lobby.lobbyHandler.leaveGame" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![]));
            };
            let game_id = text_of(payload, &["gameId", "game_id", "id"]);
            if game_id.is_empty() {
                return Ok(err_body(400, "invalid_game_id", vec![]));
            }
            match db::leave_game(&conn.pool, &game_id, &user.id).await {
                Ok(_) => Ok(response_ok(Map::new())),
                Err(e) if e.status == 404 => Ok(err_body(404, "game_not_found", vec![])),
                Err(e) => Err(e),
            }
        }
        "lobby.lobbyHandler.fastJoin" => {
            let game_version = text_of(payload, &["matchVer", "match_ver"]);
            if game_version.is_empty() {
                return Ok(ok_obj(vec![("game", Value::Null)]));
            }
            let filters = db::GameListFilters {
                game_mode: None,
                game_ver: Some(json!(game_version)),
                keyword: None,
                app_ver_code: None,
                status: None,
                offset: None,
                size: None,
            };
            let games = db::list_games(&conn.pool, &filters).await?;
            let found = games.iter().find(|candidate| {
                candidate.game.current_players < candidate.game.max_players
                    && candidate.game.password.as_ref().map(|p| p.is_empty()).unwrap_or(true)
            });
            let game_val = match found {
                Some(g) => build_legacy_game_info(&g.game, g.creator.as_ref(), ""),
                None => Value::Null,
            };
            Ok(ok_obj(vec![("game", game_val)]))
        }
        "lobby.lobbyHandler.enterGame" => {
            let Some(user) = get_authenticated_socket_user(conn, payload).await? else {
                return Ok(err_body(401, "authentication_required", vec![("updated", json!(false))]));
            };
            let game_id = text_of(payload, &["gameId", "game_id", "id"]);
            if game_id.is_empty() {
                return Ok(err_body(400, "invalid_game_id", vec![("updated", json!(false))]));
            }
            let result = db::start_game_if_creator(&conn.pool, &game_id, &user.id).await?;
            if result == "not_found" {
                return Ok(err_body(404, "game_not_found", vec![("updated", json!(false))]));
            }
            if result == "forbidden" {
                return Ok(err_body(403, "forbidden", vec![("updated", json!(false))]));
            }
            if result == "inactive" {
                return Ok(err_body(409, "game_not_waiting", vec![("updated", json!(false))]));
            }
            Ok(ok_obj(vec![("updated", json!(result == "updated"))]))
        }
        "connector.entryHandler.ping" | "connector.entryHandler.pingV2" | "connector.entryHandler.test" => {
            Ok(response_ok(Map::new()))
        }
        _ => {
            tracing::debug!(route = %route, payload_keys = ?payload.keys().collect::<Vec<_>>(), "Pomelo route not implemented");
            Ok(err_body(501, "route_not_implemented", vec![]))
        }
    }
}

async fn send_packet(writer: &mut tokio::net::tcp::OwnedWriteHalf, closed: &AtomicBool, ptype: u8, body: &[u8]) {
    if closed.load(Ordering::SeqCst) { return; }
    let data = packet(ptype, body);
    if writer.write_all(&data).await.is_err() {
        closed.store(true, Ordering::SeqCst);
    }
}

async fn send_response(writer: &mut tokio::net::tcp::OwnedWriteHalf, closed: &AtomicBool, id: u32, value: &Value) {
    if id == 0 || closed.load(Ordering::SeqCst) { return; }
    let json_bytes = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    let mut body = Vec::with_capacity(2 + json_bytes.len());
    body.push(MESSAGE_RESPONSE << 1);
    body.extend_from_slice(&encode_varint(id));
    body.push(b'0');
    body.extend_from_slice(&json_bytes);
    send_packet(writer, closed, PACKET_DATA, &body).await;
}

async fn process_packet(
    conn: &mut ConnState,
    writer: &mut tokio::net::tcp::OwnedWriteHalf,
    ptype: u8,
    body: &[u8],
) -> Result<(), crate::error::AppError> {
    if ptype == PACKET_HANDSHAKE {
        conn.handshake = true;
        let payload = serde_json::to_vec(&json!({
            "code": 200,
            "sys": { "heartbeat": 10, "dict": {}, "protos": {} }
        })).unwrap_or_default();
        send_packet(writer, &conn.closed, PACKET_HANDSHAKE, &payload).await;
        return Ok(());
    }
    if ptype == PACKET_HANDSHAKE_ACK { return Ok(()); }
    if ptype == PACKET_HEARTBEAT {
        send_packet(writer, &conn.closed, PACKET_HEARTBEAT, &[]).await;
        return Ok(());
    }
    if ptype != PACKET_DATA { return Ok(()); }

    let message = match parse_message(body) {
        Ok(m) => m,
        Err(e) => {
            // Mirror the Node behaviour: an unparseable DATA packet destroys the socket.
            tracing::error!(error = %e, "Pomelo packet failed");
            conn.closed.store(true, Ordering::SeqCst);
            conn.presence.untrack(conn.id);
            return Err(crate::error::AppError::internal("invalid pomelo packet"));
        }
    };
    tracing::debug!(route = %message.route, id = message.id, "Pomelo request");
    if message.msg_type != MESSAGE_REQUEST && message.msg_type != MESSAGE_NOTIFY {
        return Ok(());
    }
    match handle_route(conn, &message.route, &message.payload).await {
        Ok(result) => {
            if message.msg_type == MESSAGE_REQUEST {
                send_response(writer, &conn.closed, message.id, &result).await;
            }
            Ok(())
        }
        Err(e) => {
            tracing::error!(error = %e, "Pomelo packet failed");
            if message.msg_type == MESSAGE_REQUEST {
                send_response(writer, &conn.closed, message.id, &json!({ "code": 500, "desc": "server_error" })).await;
            }
            Ok(())
        }
    }
}

async fn handle_connection(stream: TcpStream, state: AppState) {
    let peer = stream.peer_addr().ok();
    let remote_ip = peer.map(|p| p.ip().to_string()).unwrap_or_default();
    let local_port = stream.local_addr().map(|a| a.port()).unwrap_or(state.config.pomelo_port);
    let (mut reader, mut writer) = stream.into_split();
    let id = SOCKET_ID_SEQ.fetch_add(1, Ordering::SeqCst);
    let closed = Arc::new(AtomicBool::new(false));
    let (tx, mut rx) = mpsc::channel::<Vec<u8>>(32);

    let closed_reader = closed.clone();
    let presence_reader = state.presence.clone();
    let reader_task = tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    if tx.send(buf[..n].to_vec()).await.is_err() { break; }
                }
                Err(_) => break,
            }
        }
        closed_reader.store(true, Ordering::SeqCst);
        presence_reader.untrack(id);
    });

    let mut conn = ConnState {
        id,
        pool: state.pool.clone(),
        config: state.config.clone(),
        presence: state.presence.clone(),
        closed: closed.clone(),
        remote_ip: remote_ip.clone(),
        local_port,
        handshake: false,
        pomelo_uid: None,
        pomelo_user: None,
        pomelo_session_id: None,
    };

    let mut buffer: Vec<u8> = Vec::new();
    'outer: while let Some(chunk) = rx.recv().await {
        buffer.extend_from_slice(&chunk);
        loop {
            if buffer.len() < 4 { break; }
            let length = ((buffer[1] as usize) << 16) | ((buffer[2] as usize) << 8) | (buffer[3] as usize);
            if buffer.len() < length + 4 { break; }
            let ptype = buffer[0];
            let body = buffer[4..4 + length].to_vec();
            buffer.drain(..4 + length);
            if let Err(e) = process_packet(&mut conn, &mut writer, ptype, &body).await {
                tracing::error!(error = %e, "Pomelo packet processing stopped");
                if closed.load(Ordering::SeqCst) {
                    break 'outer;
                }
            }
            if closed.load(Ordering::SeqCst) {
                // Give the close path a chance to flush any final error response is not needed.
                break 'outer;
            }
        }
    }

    closed.store(true, Ordering::SeqCst);
    state.presence.untrack(id);
    reader_task.abort();
    tracing::debug!(address = %remote_ip, port = ?peer.map(|p| p.port()), "Pomelo client disconnected");
}

pub async fn start_pomelo_server(state: AppState) {
    let addr = format!("0.0.0.0:{}", state.config.pomelo_port);
    let listener = match TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            tracing::error!(error = %e, "Pomelo server error");
            return;
        }
    };
    tracing::info!(port = state.config.pomelo_port, "Pomelo compatibility server is running");
    loop {
        match listener.accept().await {
            Ok((stream, addr)) => {
                let _ = stream.set_nodelay(true);
                tracing::debug!(address = %addr.ip(), port = addr.port(), "Pomelo client connected");
                let state = state.clone();
                tokio::spawn(async move {
                    let _ = tokio::time::timeout(Duration::from_secs(60 * 60 * 24), handle_connection(stream, state)).await;
                });
            }
            Err(e) => {
                tracing::error!(error = %e, "Pomelo accept error");
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }
    }
}

#[allow(dead_code)]
fn _unused_hashset(_s: &HashSet<String>) {}
