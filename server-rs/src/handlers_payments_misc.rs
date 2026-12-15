use std::collections::HashMap;

use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::db;
use crate::error::{AppError, AppResult};
use crate::handlers_auth::{optional_auth, require_auth};
use crate::models::{iso, Package};
use crate::state::AppState;
use crate::util::*;

fn pick_truthy(map: &Map<String, Value>, keys: &[&str]) -> Option<Value> {
    for k in keys {
        if let Some(v) = map.get(*k) {
            if js_truthy(v) { return Some(v.clone()); }
        }
    }
    None
}

fn safe_int_value(v: Option<&Value>) -> Option<i64> {
    let value = v?;
    let n = js_number(value);
    if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 {
        Some(n as i64)
    } else {
        None
    }
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

pub async fn get_packages_list(State(state): State<AppState>) -> AppResult<Response> {
    let packages = db::get_packages(&state.pool).await?;
    let data: Vec<Value> = packages.iter().map(to_legacy_package).collect();
    Ok(json_response(200, json!({ "code": 200, "msg": "success", "message": "success", "desc": "success", "data": data })))
}

pub async fn get_vip_packages_list(State(state): State<AppState>) -> AppResult<Response> {
    let packages = db::get_vip_packages(&state.pool).await?;
    let data: Vec<Value> = packages.iter().map(to_legacy_vip_package).collect();
    Ok(json_response(200, json!({ "code": 200, "msg": "success", "message": "success", "desc": "success", "data": data })))
}

async fn balance_value(state: &AppState, headers: &HeaderMap, body: &Map<String, Value>, query: &Map<String, Value>, coupon: bool) -> AppResult<Response> {
    let auth = optional_auth(state, headers, body, query).await?;
    let user_id: Option<String> = if let Some(a) = auth {
        Some(a.user.id)
    } else {
        pick_truthy(body, &["uid"]).or_else(|| pick_truthy(query, &["uid"])).map(|v| js_string(&v))
    };
    let Some(user_id) = user_id else {
        return Ok(json_response(200, json!({ "code": 200, "message": "success", "msg": "success", "data": 0 })));
    };
    let (balance, coupon_balance, _currency) = db::get_balance(&state.pool, &user_id).await?;
    let data = if coupon { coupon_balance } else { balance };
    Ok(json_response(200, json!({ "code": 200, "message": "success", "msg": "success", "data": data })))
}

pub async fn get_balance(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    balance_value(&state, &headers, &body, &query, false).await
}

pub async fn get_coupon_balance(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    balance_value(&state, &headers, &body, &query, true).await
}

pub async fn consume_item(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let props_id = body.get("propsId").filter(|v| js_truthy(v));
    let count = safe_int_value(body.get("count")).filter(|c| *c > 0);
    let (Some(_props_id), Some(count)) = (props_id, count) else {
        return Ok(json_response(400, error_body("Props ID and a positive integer count are required", 400)));
    };
    let remaining = db::consume_item(&state.pool, &auth.user.id, count).await?;
    let data = serde_json::to_string(&json!({ "icon": "", "success": true, "remaining_balance": remaining })).unwrap_or_default();
    Ok(json_response(200, json!({ "code": 201, "msg": "success", "message": "success", "data": data })))
}

pub async fn consume_coupon(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let props_id = body.get("propsId").filter(|v| js_truthy(v));
    let count = safe_int_value(body.get("count")).filter(|c| *c > 0);
    let (Some(_props_id), Some(count)) = (props_id, count) else {
        return Ok(json_response(400, error_body("Props ID and a positive integer count are required", 400)));
    };
    let remaining = db::consume_coupon(&state.pool, &auth.user.id, count).await?;
    let data = serde_json::to_string(&json!({ "icon": "", "success": true, "remaining_balance": remaining })).unwrap_or_default();
    Ok(json_response(200, json!({ "code": 200, "msg": "success", "message": "success", "data": data })))
}

pub async fn generate_order(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let type_val = body.get("type");
    let type_ok = matches!(type_val, Some(Value::String(_)) | Some(Value::Number(_)))
        && type_val.map(|v| !js_string(v).trim().is_empty()).unwrap_or(false);
    if !type_ok {
        return Ok(json_response(400, error_body("Type is required", 400)));
    }
    let order_type = js_string(type_val.unwrap());
    let legacy_props_id = safe_int_value(body.get("propsId")).filter(|v| *v > 0);
    let Some(legacy_props_id) = legacy_props_id else {
        return Ok(json_response(400, error_body("A valid package ID is required", 400)));
    };
    let props_count: Option<i32> = match body.get("propsCount") {
        None => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(v) => {
            let n = js_number(v);
            if n.is_finite() && n.fract() == 0.0 && n > 0.0 && n <= 2_147_483_647.0 {
                Some(n as i32)
            } else {
                return Ok(json_response(400, error_body("Props count must be a positive integer", 400)));
            }
        }
    };
    let currency = match body.get("currency") {
        Some(Value::String(s)) if !s.trim().is_empty() => s.clone(),
        _ => "USD".to_string(),
    };
    let order = db::generate_order(&state.pool, &auth.user.id, &order_type, legacy_props_id, props_count, &currency).await?;
    Ok(json_response(200, json!({ "code": 200, "msg": "success", "message": "success", "data": order.order_id })))
}

pub async fn query_order(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let order_id = pick_truthy(&query, &["orderId"]).or_else(|| pick_truthy(&body, &["orderId"]));
    let Some(order_id) = order_id else {
        return Ok(json_response(400, error_body("Order ID is required", 400)));
    };
    let order = db::query_order(&state.pool, &js_string(&order_id), &auth.user.id).await?;
    let Some(order) = order else {
        return Ok(json_response(404, error_body("Order not found", 404)));
    };
    let result_code = if order.status == "completed" { 200 } else if order.status == "pending" { 406 } else { 500 };
    Ok(json_response(200, json!({
        "code": result_code,
        "msg": "success",
        "message": "success",
        "data": to_legacy_order(&order)
    })))
}

pub async fn order_history(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let mut source = query.clone();
    for (k, v) in body {
        source.insert(k, v);
    }
    let order_type = source.get("type").filter(|v| js_truthy(v)).map(js_string);
    let is_finish = match source.get("isFinish") {
        None => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(v) => {
            let lower = js_string(v).to_lowercase();
            Some(matches!(lower.as_str(), "1" | "true" | "yes"))
        }
    };
    let parse_int = |key: &str, default: i64| -> f64 {
        match source.get(key) {
            None => default as f64,
            Some(v) => js_parse_int(v).filter(|n| n.is_finite()).unwrap_or(0.0),
        }
    };
    let offset = parse_int("offset", 0).max(0.0).trunc() as i64;
    let size = parse_int("size", 20).max(1.0).trunc() as i64;
    let orders = db::get_order_history(&state.pool, &auth.user.id, &db::OrderHistoryFilters { order_type, is_finish }, offset, size).await?;
    Ok(json_response(200, json!({
        "code": 200,
        "msg": "success",
        "message": "success",
        "data": to_legacy_order_history(&orders)
    })))
}

pub async fn process_payment(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(order_id_val) = body.get("orderId").filter(|v| js_truthy(v)) else {
        return Ok(json_response(400, error_body("Order ID is required", 400)));
    };
    let order_id = js_string(order_id_val);
    let _payment_method = body.get("paymentMethod").filter(|v| js_truthy(v)).map(js_string).unwrap_or_else(|| "balance".into());
    let remaining = db::process_payment(&state.pool, &auth.user.id, &order_id).await?;
    Ok(json_response(200, success_response(json!({
        "success": true,
        "orderId": order_id_val,
        "remaining_balance": remaining
    }))))
}

pub async fn purchase_vip(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(package_id) = body.get("packageId").filter(|v| js_truthy(v)) else {
        return Ok(json_response(400, error_body("Package ID is required", 400)));
    };
    let expiration = db::purchase_vip_package(&state.pool, &auth.user.id, &js_string(package_id)).await?;
    Ok(json_response(200, success_response(json!({
        "success": true,
        "vip_level": FREE_VIP_LEVEL,
        "expire_date": iso(&expiration)
    }))))
}

// ---------------------------------------------------------------------------
// Shop
// ---------------------------------------------------------------------------

pub fn chest_list() -> Value {
    json!([
        {
            "id": 1001, "category": 1, "name": "Basic Chest", "icon": "", "description": "Contains common items",
            "feeType": 1, "bonusType": 0, "expireTime": 0, "hebiPrice": 100, "realHebiPrice": 100,
            "guidePrice": 100, "discount": 1, "recommend": 1, "vipType": 0, "vipLevel": 0,
            "googleId": "", "googleName": "", "googleStatus": "", "googlePrice": "", "scope": "0",
            "cd": 0, "isRepeat": 1, "isUseingCoupon": 0, "coupon": 0, "scopeList": []
        },
        {
            "id": 1002, "category": 1, "name": "Rare Chest", "icon": "", "description": "Contains rare items",
            "feeType": 1, "bonusType": 0, "expireTime": 0, "hebiPrice": 500, "realHebiPrice": 500,
            "guidePrice": 500, "discount": 1, "recommend": 0, "vipType": 0, "vipLevel": 0,
            "googleId": "", "googleName": "", "googleStatus": "", "googlePrice": "", "scope": "0",
            "cd": 0, "isRepeat": 1, "isUseingCoupon": 0, "coupon": 0, "scopeList": []
        }
    ])
}

pub async fn get_scope_list(State(_state): State<AppState>) -> AppResult<Response> {
    Ok(json_response(200, success_response(json!([
        { "scope": "0", "name": "All" },
        { "scope": "1", "name": "Items" },
        { "scope": "2", "name": "VIP" }
    ]))))
}

pub async fn get_chest_list(State(_state): State<AppState>) -> AppResult<Response> {
    Ok(json_response(200, success_response(chest_list())))
}

pub async fn get_shop_items(State(_state): State<AppState>) -> AppResult<Response> {
    Ok(json_response(200, success_response(chest_list())))
}

pub async fn get_shop_item(State(state): State<AppState>, Path(item_id): Path<String>) -> AppResult<Response> {
    if let Some(arr) = chest_list().as_array() {
        if let Some(found) = arr.iter().find(|item| item.get("id").map(|id| js_string(id) == item_id).unwrap_or(false)) {
            return Ok(json_response(200, success_response(found.clone())));
        }
    }
    let package: Option<Package> = sqlx::query_as("SELECT * FROM packages WHERE id = $1")
        .bind(&item_id).fetch_optional(&state.pool).await?;
    match package {
        Some(p) => Ok(json_response(200, success_response(p.to_json()))),
        None => Ok(json_response(404, json!({ "code": 404, "msg": "Item not found", "data": null }))),
    }
}

// ---------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------

pub async fn get_guide(State(_state): State<AppState>) -> AppResult<Response> {
    Ok(json_response(200, success_response(json!({
        "version": "1.0.0",
        "sections": [
            {
                "title": "Getting Started",
                "steps": [
                    "Create an account or login with social media",
                    "Set up your profile and avatar",
                    "Browse available games or create your own",
                    "Invite friends to play together"
                ]
            },
            {
                "title": "Creating a Game",
                "steps": [
                    "Select \"Create Game\" from the menu",
                    "Choose game mode and map",
                    "Set player limit and password (optional)",
                    "Start the server and invite players"
                ]
            },
            {
                "title": "Making Friends",
                "steps": [
                    "Search for players by nickname or UID",
                    "Send friend request",
                    "Wait for acceptance",
                    "Chat and play together"
                ]
            }
        ]
    }))))
}

pub async fn get_notices(State(_state): State<AppState>, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let area = body.get("area").filter(|v| js_truthy(v)).map(js_string);
    let default_content = "Start your multiplayer adventure today.";
    let notices = vec![
        json!({
            "id": "1", "title": "Welcome to Multiplayer Master!", "content": default_content,
            "type": "info", "priority": "high", "area": "all", "created_at": now_iso()
        }),
        json!({
            "id": "2", "title": "New Game Mode Available", "content": "Check out the new survival mode!",
            "type": "feature", "priority": "medium", "area": "game", "created_at": now_iso()
        })
    ];
    let result: Vec<Value> = match &area {
        Some(a) if a != "all" => notices.into_iter().filter(|n| {
            let n_area = n.get("area").and_then(|v| v.as_str()).unwrap_or("");
            n_area == "all" || n_area == a
        }).collect(),
        _ => notices,
    };
    Ok(json_response(200, success_response(Value::Array(result))))
}

pub async fn get_online_params(State(_state): State<AppState>) -> AppResult<Response> {
    Ok(json_response(200, success_response(json!({
        "onlineParam": [
            { "name": "max_games_per_server", "value": "100" },
            { "name": "max_players_per_game", "value": "20" },
            { "name": "default_timeout", "value": "300" },
            { "name": "chat_max_message_length", "value": "500" },
            { "name": "chat_rate_limit", "value": "10" },
            { "name": "max_friends", "value": "1000" },
            { "name": "friend_request_expiry", "value": "7" },
            { "name": "supported_currencies", "value": "USD,EUR,GBP" },
            { "name": "min_purchase", "value": "0.99" },
            { "name": "max_purchase", "value": "999.99" }
        ]
    }))))
}

pub async fn report_exception(State(_state): State<AppState>, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let mut source = query.clone();
    for (k, v) in body {
        source.insert(k, v);
    }
    let _error_type = pick_truthy(&source, &["error_type", "apiName"]).map(|v| js_string(&v)).unwrap_or_else(|| "legacy_exception".into());
    let _error_message = pick_truthy(&source, &["error_message", "exceptionInfo", "requestParam"]).map(|v| js_string(&v)).unwrap_or_else(|| "Legacy client exception".into());
    Ok(json_response(200, success_response(json!({
        "success": true,
        "message": "Exception reported successfully",
        "report_id": format!("EXC{}", now_millis())
    }))))
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

fn opt_string(map: &Map<String, Value>, key: &str) -> Option<String> {
    map.get(key).filter(|v| !v.is_null()).map(js_string)
}

fn page_and_size(query: &Map<String, Value>) -> AppResult<(i64, i64)> {
    let parse = |key: &str, default: f64| -> AppResult<i64> {
        match query.get(key) {
            None => Ok(default as i64),
            Some(v) => {
                let n = js_number(v);
                if !n.is_finite() { return Err(AppError::internal("Invalid pagination value")); }
                Ok(n.trunc() as i64)
            }
        }
    };
    let page = parse("page", 1.0)?;
    let page_size = parse("pageSize", 20.0)?;
    Ok((page, page_size))
}

pub async fn insert_user_feedback(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, ParsedBody(body): ParsedBody) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &body, &query).await?;
    let Some(content_val) = body.get("content").filter(|v| js_truthy(v)) else {
        return Ok(json_response(400, error_body("Content is required", 400)));
    };
    let nickname = body.get("nickname").filter(|v| js_truthy(v)).map(js_string).or_else(|| auth.user.nickname.clone());
    let fb = db::create_feedback(&state.pool, db::NewFeedback {
        user_id: auth.user.id.clone(),
        app_type: opt_string(&body, "app_type"),
        feedback_type: opt_string(&body, "feedback_type"),
        box_id: opt_string(&body, "box_id"),
        nickname,
        content: js_string(content_val),
        game_version: opt_string(&body, "game_version"),
        product_version: opt_string(&body, "product_version"),
        android_version: opt_string(&body, "android_version"),
        device_name: opt_string(&body, "device_name"),
        email: opt_string(&body, "email"),
        country: opt_string(&body, "country"),
        language: opt_string(&body, "language"),
        network: opt_string(&body, "network"),
        imei: opt_string(&body, "imei"),
        ip: opt_string(&body, "ip"),
    }).await?;
    Ok(json_response(200, success_response(fb.to_json())))
}

pub async fn get_feedback_by_id(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery, Path(feedback_id): Path<String>) -> AppResult<Response> {
    let _auth = require_auth(&state, &headers, &Map::new(), &query).await?;
    let row = db::get_feedback_by_id(&state.pool, &feedback_id).await?;
    let Some((fb, user)) = row else {
        return Ok(json_response(404, error_body("Feedback not found", 404)));
    };
    let mut obj = fb.to_json();
    if let (Some(map), Some(user)) = (obj.as_object_mut(), user) {
        map.insert("user".into(), json!({
            "id": user.id, "uid": user.uid, "nickname": user.nickname, "email": user.email
        }));
    }
    Ok(json_response(200, success_response(obj)))
}

pub async fn get_feedbacks_by_user(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery) -> AppResult<Response> {
    let auth = require_auth(&state, &headers, &Map::new(), &query).await?;
    let (page, page_size) = page_and_size(&query)?;
    let rows = db::get_feedbacks_by_user(&state.pool, &auth.user.id, page, page_size).await?;
    Ok(json_response(200, success_response(Value::Array(rows.iter().map(|r| r.to_json()).collect()))))
}

pub async fn get_all_feedbacks(State(state): State<AppState>, headers: HeaderMap, ParsedQuery(query): ParsedQuery) -> AppResult<Response> {
    let _auth = require_auth(&state, &headers, &Map::new(), &query).await?;
    let (page, page_size) = page_and_size(&query)?;
    let feedback_type = query.get("feedback_type").and_then(|v| v.as_str()).map(|s| s.to_string());
    let app_type = query.get("app_type").and_then(|v| v.as_str()).map(|s| s.to_string());
    let rows = db::get_all_feedbacks(&state.pool, page, page_size, feedback_type.as_deref(), app_type.as_deref()).await?;
    let data: Vec<Value> = rows.into_iter().map(|(fb, user)| {
        let mut obj = fb.to_json();
        if let (Some(map), Some(user)) = (obj.as_object_mut(), user) {
            map.insert("user".into(), json!({
                "id": user.id, "uid": user.uid, "nickname": user.nickname
            }));
        }
        obj
    }).collect();
    Ok(json_response(200, success_response(Value::Array(data))))
}

#[allow(dead_code)]
fn _unused_map(_m: &HashMap<String, String>) {}
