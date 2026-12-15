use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Response;
use rand::Rng;
use serde_json::{json, Map, Value};

use crate::db;
use crate::error::{AppError, AppResult};
use crate::handlers_auth::{optional_auth, require_auth};
use crate::state::AppState;
use crate::util::*;

fn pick_truthy(body: &Map<String, Value>, keys: &[&str]) -> Option<Value> {
    for k in keys {
        if let Some(v) = body.get(*k) {
            if js_truthy(v) { return Some(v.clone()); }
        }
    }
    None
}

fn normalize_friend_list_type(list_type: Option<&Value>) -> &'static str {
    let normalized = match list_type {
        Some(v) => js_string(v),
        None => "all".to_string(),
    };
    match normalized.as_str() {
        "0" | "received" => "received",
        "1" | "online" => "online",
        "pending" => "pending",
        "2" | "all" => "all",
        _ => "all",
    }
}

fn int_or_default(value: Option<&Value>, fallback: i64) -> i64 {
    match value {
        Some(v) => {
            let n = js_number(v);
            if n.is_finite() && n.abs() <= 9_007_199_254_740_991.0 { n.trunc() as i64 } else { fallback }
        }
        None => fallback,
    }
}

pub async fn friend_list(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let requested = pick_truthy(&body, &["userId"]).map(|v| js_string(&v)).unwrap_or_else(|| auth.user.id.clone());
    let target = db::resolve_user_id(&state.pool, &requested).await?;
    if target != auth.user.id {
        return Ok(json_response(403, error_body("Cannot access another user friend list", 403)));
    }
    let list_type = normalize_friend_list_type(body.get("listType"));
    let connected = state.presence.connected_sessions();
    let friends = db::get_friend_list(&state.pool, &target, list_type, &connected).await?;
    Ok(json_response(200, build_legacy_friend_list_mapped(&friends)))
}

pub async fn search_friends(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let search_key = body.get("searchKey").filter(|v| js_truthy(v)).map(js_string);
    let start_num = body.get("start").map(js_number).filter(|n| n.is_finite()).unwrap_or(0.0);
    let Some(search_key) = search_key else {
        return Ok(json_response(200, build_legacy_search_friend_response_raw(&[], start_num)));
    };
    let start = int_or_default(body.get("start"), 0);
    let rows = int_or_default(body.get("rows"), 20);
    let users = db::search_friends(&state.pool, &auth.user.id, &search_key, start, rows).await?;
    let raw: Vec<Value> = users.iter().map(|u| u.to_json()).collect();
    Ok(json_response(200, build_legacy_search_friend_response_raw(&raw, start_num)))
}

pub async fn send_friend_application(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(friend_id) = pick_truthy(&body, &["friendId"]) else {
        return Ok(json_response(401, error_body("Authentication required", 401)));
    };
    let target = db::resolve_user_id(&state.pool, &js_string(&friend_id)).await?;
    db::send_friend_request(&state.pool, &auth.user.id, &target).await?;
    Ok(json_response(200, build_legacy_friend_action_response()))
}

pub async fn accept_friend(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(friend_id) = pick_truthy(&body, &["friendId"]) else {
        return Ok(json_response(401, error_body("Authentication required", 401)));
    };
    let target = db::resolve_user_id(&state.pool, &js_string(&friend_id)).await?;
    db::accept_friend_request(&state.pool, &auth.user.id, &target).await?;
    Ok(json_response(200, build_legacy_friend_action_response()))
}

pub async fn refuse_friend(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(friend_id) = pick_truthy(&body, &["friendId"]) else {
        return Ok(json_response(401, error_body("Authentication required", 401)));
    };
    let target = db::resolve_user_id(&state.pool, &js_string(&friend_id)).await?;
    db::refuse_friend_request(&state.pool, &auth.user.id, &target).await?;
    Ok(json_response(200, build_legacy_friend_action_response()))
}

pub async fn delete_friend(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(friend_id) = pick_truthy(&body, &["friendId"]) else {
        return Ok(json_response(401, error_body("Authentication required", 401)));
    };
    let target = db::resolve_user_id(&state.pool, &js_string(&friend_id)).await?;
    db::delete_friend(&state.pool, &auth.user.id, &target).await?;
    Ok(json_response(200, build_legacy_friend_action_response()))
}

pub async fn get_person_info(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let _ = auth;
    let Some(requested) = pick_truthy(&body, &["userId", "ids"]) else {
        return Ok(json_response(200, json!({ "code": 200, "msg": "success", "data": [] })));
    };
    let target = db::resolve_user_id(&state.pool, &js_string(&requested)).await?;
    let person = db::get_person_info(&state.pool, &target).await?
        .ok_or_else(|| AppError::not_found("User not found"))?;
    let raw = raw_user_to_legacy_friend(&person.to_json());
    Ok(json_response(200, json!({ "code": 200, "msg": "success", "data": [raw] })))
}

// ---------------------------------------------------------------------------
// HTTP game routes
// ---------------------------------------------------------------------------

pub async fn get_game_list(State(state): State<AppState>, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let mut merged = query.clone();
    for (k, v) in body {
        merged.insert(k, v);
    }
    let filters = db::GameListFilters::from_map(&merged);
    let requested_ver = merged.get("gameVer").filter(|v| js_truthy(v)).map(js_string).unwrap_or_default();
    let games = db::list_games(&state.pool, &filters).await?;
    Ok(json_response(200, build_legacy_game_list_response(&games, &requested_ver)))
}

pub async fn get_game_resources(State(_state): State<AppState>) -> AppResult<Response> {
    Ok(json_response(200, build_legacy_online_resources_response()))
}

pub async fn set_queue_uid(State(_state): State<AppState>, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let mut data = Map::new();
    if let Some(v) = body.get("clientId") { data.insert("clientId".into(), v.clone()); }
    if let Some(v) = body.get("uid") { data.insert("uid".into(), v.clone()); }
    data.insert("queued".into(), json!(true));
    let position = rand::thread_rng().gen_range(0..100);
    data.insert("position".into(), json!(position));
    Ok(json_response(200, success_response(Value::Object(data))))
}

fn body_opt_int(body: &Map<String, Value>, key: &str) -> Option<i32> {
    body.get(key).filter(|v| js_truthy(v)).and_then(|v| {
        let n = js_number(v);
        if n.is_finite() { Some(n.trunc() as i32) } else { None }
    })
}

pub async fn create_game(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(name_val) = body.get("name").filter(|v| js_truthy(v)) else {
        return Ok(json_response(400, error_body("Game name is required", 400)));
    };
    let name = js_string(name_val);
    let game = db::create_game(&state.pool, db::NewGame {
        name,
        creator_id: auth.user.id.clone(),
        game_mode: body.get("game_mode").filter(|v| js_truthy(v)).map(js_string),
        game_ver: None,
        game_map: body.get("game_map").filter(|v| js_truthy(v)).map(js_string),
        max_players: body_opt_int(&body, "max_players"),
        locked: None,
        locked_player_ids: None,
        password: body.get("password").filter(|v| !v.is_null()).map(js_string),
        ip: None, port: None, udp_ip: None, udp_port: None,
    }).await?;
    let joined = db::join_game(&state.pool, &game.game_id, &auth.user.id, "host").await?;
    Ok(json_response(200, success_response(joined.to_json())))
}

pub async fn join_game(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = optional_auth(&state, &headers, &body, &query).await?;
    let Some(game_id_val) = body.get("gameId").filter(|v| js_truthy(v)) else {
        return Ok(json_response(400, error_body("Game ID is required", 400)));
    };
    let game_id = js_string(game_id_val);
    let game = db::get_game_by_identifier_ref(&state.pool, &game_id).await?;
    let Some(game) = game else {
        return Ok(json_response(200, build_legacy_join_room_response(200, "success", false, false, false, false, false)));
    };
    if let Some(pw) = game.password.as_ref().filter(|p| !p.is_empty()) {
        let provided = body.get("password").filter(|v| js_truthy(v)).map(js_string).unwrap_or_default();
        if &provided != pw {
            return Ok(json_response(200, build_legacy_join_room_response(200, "success", true, true, true, false, false)));
        }
    }
    let Some(auth) = auth else {
        let full = game.current_players >= game.max_players;
        let available = game.status == "waiting" || game.status == "playing";
        return Ok(json_response(200, build_legacy_join_room_response(200, "success", available, true, false, full, true)));
    };
    let joined = db::join_game(&state.pool, &game_id, &auth.user.id, "player").await?;
    let full = joined.game.current_players >= joined.game.max_players;
    Ok(json_response(200, build_legacy_join_room_response(200, "success", true, true, false, full, true)))
}

pub async fn leave_game(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(game_id_val) = body.get("gameId").filter(|v| js_truthy(v)) else {
        return Ok(json_response(400, error_body("Game ID is required", 400)));
    };
    let game = db::leave_game(&state.pool, &js_string(game_id_val), &auth.user.id).await?;
    Ok(json_response(200, success_response(game.to_json())))
}

pub async fn update_game_status(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let _ = auth;
    let game_id = body.get("gameId").filter(|v| js_truthy(v));
    let status = body.get("status").filter(|v| js_truthy(v));
    let (Some(game_id), Some(status)) = (game_id, status) else {
        return Ok(json_response(400, error_body("Game ID and status are required", 400)));
    };
    let game = db::update_game_status(&state.pool, &js_string(game_id), &js_string(status)).await?;
    Ok(json_response(200, success_response(game.to_json())))
}
