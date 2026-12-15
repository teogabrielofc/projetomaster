use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::json;

#[derive(Debug, Clone)]
pub struct AppError {
    pub message: String,
    pub status: u16,
    pub code: i64,
}

impl AppError {
    pub fn new(message: impl Into<String>, status: u16, code: i64) -> Self {
        Self { message: message.into(), status, code }
    }
    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(message, 400, 400)
    }
    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(message, 401, 401)
    }
    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(message, 403, 403)
    }
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(message, 404, 404)
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(message, 500, 500)
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for AppError {}

impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        tracing::error!(error = %err, "database error");
        AppError::new("Internal server error", 500, 500)
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let body = json!({
            "code": self.code,
            "msg": self.message,
            "data": null
        });
        (status, axum::Json(body)).into_response()
    }
}

pub type AppResult<T> = Result<T, AppError>;
