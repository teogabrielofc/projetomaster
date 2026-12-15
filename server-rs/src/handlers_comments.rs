use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::db;
use crate::error::{AppError, AppResult};
use crate::handlers_auth::require_auth;
use crate::models::iso;
use crate::state::AppState;
use crate::util::*;

fn comment_request_body(value: &Value) -> Map<String, Value> {
    let inner = match value {
        Value::Object(map) => match map.get("body") {
            Some(v) if js_truthy(v) => v.clone(),
            _ => value.clone(),
        },
        other => other.clone(),
    };
    parse_legacy_comment_body(&inner)
}

fn pick_truthy(body: &Map<String, Value>, keys: &[&str]) -> Option<Value> {
    for k in keys {
        if let Some(v) = body.get(*k) {
            if js_truthy(v) { return Some(v.clone()); }
        }
    }
    None
}

fn safe_int(value: &Value) -> Option<i64> {
    let n = js_number(value);
    if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 {
        Some(n as i64)
    } else {
        None
    }
}

fn non_negative_integer(value: Option<&Value>, fallback: i64) -> i64 {
    value.and_then(safe_int).filter(|n| *n >= 0).unwrap_or(fallback)
}

fn positive_integer(value: Option<&Value>, fallback: i64) -> i64 {
    value.and_then(safe_int).filter(|n| *n > 0).unwrap_or(fallback)
}

pub async fn get_comments_for_game(State(state): State<AppState>, ParsedValue(value): ParsedValue) -> AppResult<Response> {
    let body = comment_request_body(&value);
    let explicit_game_id = pick_truthy(&body, &["gameId", "game_id"]);
    let game_id = explicit_game_id.clone().or_else(|| pick_truthy(&body, &["objId"]));
    let Some(_game_id) = game_id else {
        return Ok(json_response(400, error_body("Game ID is required", 400)));
    };
    let page_size = positive_integer(body.get("pageSize"), 20);
    let page = positive_integer(body.get("page"), 1);
    let index = if !body.contains_key("index") {
        if page == 1 { 0 } else { (page - 1) * page_size + 1 }
    } else {
        non_negative_integer(body.get("index"), 0)
    };

    let internal_game_id = match &explicit_game_id {
        Some(v) => Some(db::resolve_game_internal_id(&state.pool, &js_string(v)).await?),
        None => db::resolve_legacy_game_id(&state.pool, None, false).await?,
    };

    let Some(internal_game_id) = internal_game_id else {
        let payload = json!({
            "code": 200, "msg": "success",
            "result": { "comments": [], "statistics": { "totalCount": 0 } }
        });
        let data = json!({ "comments": [], "total": 0, "page": page, "index": index, "pageSize": page_size });
        return Ok(json_response(200, send_legacy_comment_response(&payload, Some(data))));
    };

    let (comments, total, result_page) = db::get_comments_for_game(&state.pool, &internal_game_id, index, page_size).await?;
    let legacy_comments: Vec<Value> = comments.iter().map(to_legacy_comment).collect();
    let payload = json!({
        "code": 200, "msg": "success",
        "result": { "comments": legacy_comments, "statistics": { "totalCount": total } }
    });
    let data = json!({
        "comments": comments.iter().map(|c| c.to_json()).collect::<Vec<_>>(),
        "total": total,
        "page": result_page,
        "index": index,
        "pageSize": page_size
    });
    Ok(json_response(200, send_legacy_comment_response(&payload, Some(data))))
}

pub async fn get_comment_detail(State(state): State<AppState>, ParsedValue(value): ParsedValue) -> AppResult<Response> {
    let body = comment_request_body(&value);
    let Some(comment_id) = pick_truthy(&body, &["commentId", "comment_id", "mainCommentId"]) else {
        return Ok(json_response(400, error_body("Comment ID is required", 400)));
    };
    let index = non_negative_integer(body.get("index"), 0);
    let page_size = positive_integer(body.get("pageSize"), 5);
    let comment = db::get_comment_detail(&state.pool, &js_string(&comment_id), index, page_size).await?;
    let payload = json!({ "code": 200, "msg": "success", "result": to_legacy_comment_detail(&comment) });
    Ok(json_response(200, send_legacy_comment_response(&payload, Some(comment.to_json()))))
}

pub async fn create_comment(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedValue(value): ParsedValue) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &Map::new(), &query).await?;
    let body = comment_request_body(&value);
    let explicit_game_id = pick_truthy(&body, &["gameId", "game_id"]);
    let game_id = explicit_game_id.clone().or_else(|| pick_truthy(&body, &["objId"]));
    let content = pick_truthy(&body, &["content", "context"]);
    let (Some(_game_id), Some(content)) = (game_id, content) else {
        return Ok(json_response(400, error_body("Game ID and content are required", 400)));
    };
    let internal_game_id = match &explicit_game_id {
        Some(v) => Some(db::resolve_game_internal_id(&state.pool, &js_string(v)).await?),
        None => db::resolve_legacy_game_id(&state.pool, Some(&auth.user.id), true).await?,
    };
    let Some(internal_game_id) = internal_game_id else {
        return Ok(json_response(404, error_body("Comment target not found", 404)));
    };
    let (comment, user) = db::create_comment(&state.pool, &auth.user.id, &internal_game_id, &js_string(&content)).await?;
    let payload = json!({ "code": 200, "msg": "success", "result": {} });
    let data = json!({
        "id": comment.id,
        "user_id": comment.user_id,
        "game_id": comment.game_id,
        "content": comment.content,
        "likes": comment.likes,
        "created_at": iso(&comment.created_at),
        "user": {
            "id": user.id,
            "uid": user.uid,
            "nickname": user.nickname,
            "avatar_url": user.avatar_url,
        }
    });
    Ok(json_response(200, send_legacy_comment_response(&payload, Some(data))))
}

pub async fn create_reply(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedValue(value): ParsedValue) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &Map::new(), &query).await?;
    let body = comment_request_body(&value);
    let comment_id = pick_truthy(&body, &["commentId", "comment_id", "mainCommentId"]);
    let content = pick_truthy(&body, &["content", "context"]);
    let (Some(comment_id), Some(content)) = (comment_id, content) else {
        return Ok(json_response(400, error_body("Comment ID and content are required", 400)));
    };
    let reply = db::create_reply(&state.pool, &auth.user.id, &js_string(&comment_id), &js_string(&content)).await?;
    let payload = json!({ "code": 200, "msg": "success", "result": {} });
    Ok(json_response(200, send_legacy_comment_response(&payload, Some(reply.to_json()))))
}

pub async fn like_comment(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let _auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(comment_id) = pick_truthy(&body, &["commentId"]) else {
        return Ok(json_response(400, error_body("Comment ID is required", 400)));
    };
    let comment = db::like_comment(&state.pool, &js_string(&comment_id)).await?;
    Ok(json_response(200, success_response(comment.to_json())))
}

pub async fn delete_comment(State(state): State<AppState>, headers: HeaderMap, Path(_comment_id): Path<String>, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(comment_id) = pick_truthy(&body, &["commentId"]) else {
        return Ok(json_response(400, error_body("Comment ID is required", 400)));
    };
    db::delete_comment(&state.pool, &js_string(&comment_id), &auth.user.id).await?;
    Ok(json_response(200, success_response(json!({ "message": "Comment deleted" }))))
}

pub async fn delete_reply(State(state): State<AppState>, headers: HeaderMap, Path(_reply_id): Path<String>, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(reply_id) = pick_truthy(&body, &["replyId"]) else {
        return Ok(json_response(400, error_body("Reply ID is required", 400)));
    };
    db::delete_reply(&state.pool, &js_string(&reply_id), &auth.user.id).await?;
    Ok(json_response(200, success_response(json!({ "message": "Reply deleted" }))))
}
