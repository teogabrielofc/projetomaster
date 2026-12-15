mod config;
mod db;
mod error;
mod handlers_auth;
mod handlers_comments;
mod handlers_friends_games;
mod handlers_payments_misc;
mod models;
mod pomelo;
mod state;
#[cfg(test)]
mod tests;
mod util;

use std::net::SocketAddr;
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, Request, State};
use axum::http::StatusCode;
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::Router;
use sqlx::postgres::PgPoolOptions;
use tracing_subscriber::EnvFilter;

use crate::config::Config;
use crate::state::{is_auth_limited_path, is_payment_limited_path, AppState, RateLimiters};
use crate::util::{error_body, json_response};

async fn not_found() -> Response {
    json_response(404, error_body("Route not found", 404))
}

async fn health() -> Response {
    json_response(200, serde_json::json!({
        "code": 200,
        "msg": "Server is healthy",
        "data": {
            "status": "ok",
            "timestamp": util::now_iso(),
            "version": "1.0.0"
        }
    }))
}

async fn rate_limit_mw(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    let start = Instant::now();
    let ip = addr.ip().to_string();
    let path = req.uri().path().to_string();
    let method = req.method().clone();

    state.request_count.fetch_add(1, std::sync::atomic::Ordering::Relaxed);

    if !state.limiter.allow_api(&ip, &path) {
        tracing::warn!(%ip, %path, "API rate limit exceeded");
        return json_response(429, error_body("Too many requests from this IP, please try again later.", 429));
    }

    let auth_limited = is_auth_limited_path(&path);
    if auth_limited && !state.limiter.check_auth(&ip) {
        tracing::warn!(%ip, %path, "Auth rate limit exceeded");
        return json_response(429, error_body("Too many login attempts from this IP, please try again later.", 429));
    }

    if is_payment_limited_path(&path) && !state.limiter.allow_payment(&ip) {
        tracing::warn!(%ip, %path, "Payment rate limit exceeded");
        return json_response(429, error_body("Too many payment requests, please try again later.", 429));
    }

    let response = next.run(req).await;
    let status = response.status();

    if auth_limited && status.as_u16() >= 400 {
        state.limiter.record_auth_failure(&ip);
    }
    if status.as_u16() >= 500 {
        state.error_count.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }

    tracing::info!(
        %method,
        %path,
        status = status.as_u16(),
        duration_ms = start.elapsed().as_millis() as u64,
        "request completed"
    );
    response
}

fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health))
        // Auth
        .route("/api/m/mc/v4/user/login_facebook", post(handlers_auth::login_facebook))
        .route("/api/m/mc/v4/user/login_twitter", post(handlers_auth::login_twitter))
        .route("/api/m/mc/v4/user/login_google", post(handlers_auth::login_google))
        .route("/api/m/mc/v4/user/login_local", post(handlers_auth::login_local))
        .route("/api/m/mc/v4/user/logout", post(handlers_auth::logout))
        .route("/api/auth", post(handlers_auth::generic_auth))
        .route("/api/visitor", post(handlers_auth::create_visitor))
        .route("/api/m/mc/v4/user/loginedInfo", post(handlers_auth::get_logined_info))
        .route("/api/m/mc/v4/user/updateOnlineNickName", post(handlers_auth::update_online_nick_name))
        .route("/api/m/mc/v4/user/updateFace", post(handlers_auth::update_face))
        .route("/api/account/update", post(handlers_auth::update_account))
        .route("/api/m/mc/v4/push/getPushToken", post(handlers_auth::get_push_token))
        .route("/api/test-login", get(handlers_auth::test_login_google))
        .route("/api/test-google-login-response", get(handlers_auth::test_google_login_response))
        // Friends
        .route("/friend_list", post(handlers_friends_games::friend_list))
        .route("/searchFriends", post(handlers_friends_games::search_friends))
        .route("/friend_application", post(handlers_friends_games::send_friend_application))
        .route("/friend_accept", post(handlers_friends_games::accept_friend))
        .route("/friend_refuse", post(handlers_friends_games::refuse_friend))
        .route("/friend_del", post(handlers_friends_games::delete_friend))
        .route("/person_info", post(handlers_friends_games::get_person_info))
        // Games
        .route("/api/game/list", get(handlers_friends_games::get_game_list).post(handlers_friends_games::get_game_list))
        .route("/api/m/mc/v6/1/getMcOnlineRes-1.html", get(handlers_friends_games::get_game_resources))
        .route("/setQueueUid", post(handlers_friends_games::set_queue_uid))
        .route("/api/game/create", post(handlers_friends_games::create_game))
        .route("/api/game/join", post(handlers_friends_games::join_game))
        .route("/api/game/leave", post(handlers_friends_games::leave_game))
        .route("/api/game/status", post(handlers_friends_games::update_game_status))
        // Comments
        .route("/comments/m/mc/v6/comment/getCommentForMutiplayer", post(handlers_comments::get_comments_for_game))
        .route("/comments/m/mc/v6/comment/getCommentDetailForMutiplayer", post(handlers_comments::get_comment_detail))
        .route("/comments/m/mc/v6/commitCommentForMutiplayer", post(handlers_comments::create_comment))
        .route("/comments/m/mc/v6/commitReCommentForMutiplayer", post(handlers_comments::create_reply))
        .route("/api/comment/like", post(handlers_comments::like_comment))
        .route("/api/comment/{commentId}", delete(handlers_comments::delete_comment))
        .route("/api/reply/{replyId}", delete(handlers_comments::delete_reply))
        // Payments
        .route("/mc/oversea/api/v1/mutiplayerPay/packageList", get(handlers_payments_misc::get_packages_list))
        .route("/mc/oversea/api/v2/mutiplayerPay/vip/packages", post(handlers_payments_misc::get_vip_packages_list))
        .route("/mc/oversea/api/v1/pay/balance", get(handlers_payments_misc::get_balance))
        .route("/mc/oversea/api/v1/couponsPay/balance", get(handlers_payments_misc::get_coupon_balance))
        .route("/mc/oversea/api/v1/pay/consume", post(handlers_payments_misc::consume_item))
        .route("/mc/oversea/api/v1/couponsPay/consumeCoupon", post(handlers_payments_misc::consume_coupon))
        .route("/mc/oversea/api/v1/pay/genOrderId", post(handlers_payments_misc::generate_order))
        .route("/mc/oversea/api/v1/pay/queryOrder", get(handlers_payments_misc::query_order))
        .route("/mc/oversea/api/v1/history/list", get(handlers_payments_misc::order_history))
        .route("/mc/oversea/api/v1/pay/process", post(handlers_payments_misc::process_payment))
        .route("/mc/oversea/api/v2/pay/vip/purchase", post(handlers_payments_misc::purchase_vip))
        // Shop
        .route("/mc/oversea/api/v1/mutiplayerMarket/scopeList", get(handlers_payments_misc::get_scope_list))
        .route("/mc/oversea/api/v1/mutiplayerMarket/chestList", get(handlers_payments_misc::get_chest_list))
        .route("/mc/oversea/api/v1/mutiplayerMarket/items", get(handlers_payments_misc::get_shop_items))
        .route("/mc/oversea/api/v1/mutiplayerMarket/item/{itemId}", get(handlers_payments_misc::get_shop_item))
        // System
        .route("/api/guide/get.do", get(handlers_payments_misc::get_guide))
        .route("/api/notice/list.do", post(handlers_payments_misc::get_notices))
        .route("/api/onlineParam/list.do", get(handlers_payments_misc::get_online_params))
        .route("/api/exceptionReport/v1/exceptionReport", get(handlers_payments_misc::report_exception).post(handlers_payments_misc::report_exception))
        // Feedback
        .route("/insert_user_feedback", post(handlers_payments_misc::insert_user_feedback))
        .route("/api/feedback/{feedbackId}", get(handlers_payments_misc::get_feedback_by_id))
        .route("/api/feedback/user/list", get(handlers_payments_misc::get_feedbacks_by_user))
        .route("/api/feedback/all", get(handlers_payments_misc::get_all_feedbacks))
        .fallback(not_found)
        .layer(middleware::from_fn_with_state(state.clone(), rate_limit_mw))
        .with_state(state)
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .with_target(false)
        .init();

    let config = Config::from_env();
    if let Err(message) = config.validate() {
        eprintln!("{}", message);
        std::process::exit(1);
    }

    let mut attempt = 0;
    let pool = loop {
        attempt += 1;
        match PgPoolOptions::new()
            .max_connections(10)
            .acquire_timeout(Duration::from_secs(10))
            .connect(&config.database_url)
            .await
        {
            Ok(pool) => break pool,
            Err(e) => {
                if attempt >= 30 {
                    eprintln!("failed to connect to database: {}", e);
                    std::process::exit(1);
                }
                tracing::warn!(error = %e, attempt, "database not ready, retrying");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
    };

    let state = AppState {
        pool,
        config: config.clone(),
        presence: state::FriendPresence::default(),
        limiter: std::sync::Arc::new(RateLimiters::new()),
        request_count: std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0)),
        error_count: std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0)),
    };

    let pomelo_state = state.clone();
    tokio::spawn(async move {
        pomelo::start_pomelo_server(pomelo_state).await;
    });

    let app = build_router(state);
    let addr = SocketAddr::from(([0, 0, 0, 0], config.port));
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("failed to bind HTTP port {}: {}", config.port, e);
            std::process::exit(1);
        }
    };
    tracing::info!(port = config.port, env = %config.node_env, "Projeto Master server (Rust) started");
    if let Err(e) = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await {
        eprintln!("server error: {}", e);
        std::process::exit(1);
    }
}

#[allow(dead_code)]
fn _keep_status(_s: StatusCode) {}
