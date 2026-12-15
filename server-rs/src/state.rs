use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::config::Config;

#[derive(Clone)]
pub struct AppState {
    pub pool: sqlx::PgPool,
    pub config: Config,
    pub presence: FriendPresence,
    pub limiter: Arc<RateLimiters>,
    pub request_count: Arc<AtomicU64>,
    pub error_count: Arc<AtomicU64>,
}

// ---------------------------------------------------------------------------
// Friend presence
// ---------------------------------------------------------------------------

#[derive(Clone, Default)]
pub struct FriendPresence {
    inner: Arc<Mutex<PresenceInner>>,
}

#[derive(Default)]
struct PresenceInner {
    // session_id -> (user_id, set of socket ids)
    sessions: HashMap<String, (String, HashSet<u64>)>,
    // socket_id -> session_id
    socket_sessions: HashMap<u64, String>,
}

impl FriendPresence {
    pub fn track(&self, socket_id: u64, user_id: &str, session_id: &str, closed: &AtomicBool) {
        if user_id.is_empty() || session_id.is_empty() || closed.load(Ordering::SeqCst) {
            return;
        }
        let mut inner = self.inner.lock().unwrap();
        if let Some(current_session) = inner.socket_sessions.get(&socket_id).cloned() {
            if current_session == session_id {
                if let Some((existing_user, sockets)) = inner.sessions.get_mut(session_id) {
                    if existing_user == user_id {
                        sockets.insert(socket_id);
                    }
                }
                return;
            }
            untrack_locked(&mut inner, socket_id);
        }
        match inner.sessions.get_mut(session_id) {
            Some((existing_user, sockets)) => {
                if existing_user != user_id {
                    return;
                }
                sockets.insert(socket_id);
            }
            None => {
                let mut sockets = HashSet::new();
                sockets.insert(socket_id);
                inner.sessions.insert(session_id.to_string(), (user_id.to_string(), sockets));
            }
        }
        inner.socket_sessions.insert(socket_id, session_id.to_string());
    }

    pub fn untrack(&self, socket_id: u64) {
        let mut inner = self.inner.lock().unwrap();
        untrack_locked(&mut inner, socket_id);
    }

    pub fn connected_sessions(&self) -> Vec<(String, String)> {
        let inner = self.inner.lock().unwrap();
        inner.sessions.iter().map(|(sid, (uid, _))| (sid.clone(), uid.clone())).collect()
    }
}

fn untrack_locked(inner: &mut PresenceInner, socket_id: u64) {
    let Some(session_id) = inner.socket_sessions.remove(&socket_id) else { return; };
    let remove = match inner.sessions.get_mut(&session_id) {
        Some((_, sockets)) => {
            sockets.remove(&socket_id);
            sockets.is_empty()
        }
        None => false,
    };
    if remove {
        inner.sessions.remove(&session_id);
    }
}

// ---------------------------------------------------------------------------
// Rate limiters (in-memory, matching the legacy Node configuration)
// ---------------------------------------------------------------------------

pub struct RateLimiters {
    api: Mutex<HashMap<String, Vec<Instant>>>,
    auth: Mutex<HashMap<String, Vec<Instant>>>,
    payment: Mutex<HashMap<String, Vec<Instant>>>,
}

impl RateLimiters {
    pub fn new() -> Self {
        Self {
            api: Mutex::new(HashMap::new()),
            auth: Mutex::new(HashMap::new()),
            payment: Mutex::new(HashMap::new()),
        }
    }

    fn prune(entries: &mut Vec<Instant>, window: Duration) {
        let now = Instant::now();
        entries.retain(|t| now.duration_since(*t) < window);
    }

    fn allow(bucket: &Mutex<HashMap<String, Vec<Instant>>>, key: &str, max: usize, window: Duration) -> bool {
        let mut map = bucket.lock().unwrap();
        let entries = map.entry(key.to_string()).or_default();
        Self::prune(entries, window);
        if entries.len() >= max {
            return false;
        }
        entries.push(Instant::now());
        true
    }

    fn check_only(bucket: &Mutex<HashMap<String, Vec<Instant>>>, key: &str, max: usize, window: Duration) -> bool {
        let mut map = bucket.lock().unwrap();
        let entries = map.entry(key.to_string()).or_default();
        Self::prune(entries, window);
        entries.len() < max
    }

    fn record_failure(bucket: &Mutex<HashMap<String, Vec<Instant>>>, key: &str) {
        let mut map = bucket.lock().unwrap();
        map.entry(key.to_string()).or_default().push(Instant::now());
    }

    pub fn api_skipped(path: &str) -> bool {
        let legacy_prefixes = ["/api/m/", "/mc/oversea/", "/friend_", "/searchFriends", "/person_info"];
        path == "/api/game/list"
            || path == "/api/m/mc/v6/1/getMcOnlineRes-1.html"
            || path == "/api/notice/list.do"
            || path == "/api/onlineParam/list.do"
            || legacy_prefixes.iter().any(|p| path.starts_with(p))
    }

    pub fn allow_api(&self, ip: &str, path: &str) -> bool {
        if Self::api_skipped(path) {
            return true;
        }
        Self::allow(&self.api, ip, 100, Duration::from_secs(15 * 60))
    }

    pub fn check_auth(&self, ip: &str) -> bool {
        Self::check_only(&self.auth, ip, 5, Duration::from_secs(15 * 60))
    }

    pub fn record_auth_failure(&self, ip: &str) {
        Self::record_failure(&self.auth, ip);
    }

    pub fn allow_payment(&self, ip: &str) -> bool {
        Self::allow(&self.payment, ip, 10, Duration::from_secs(60))
    }
}

pub fn is_auth_limited_path(path: &str) -> bool {
    matches!(
        path,
        "/api/m/mc/v4/user/login_facebook"
            | "/api/m/mc/v4/user/login_twitter"
            | "/api/m/mc/v4/user/login_google"
            | "/api/m/mc/v4/user/login_local"
            | "/api/auth"
    )
}

pub fn is_payment_limited_path(path: &str) -> bool {
    matches!(
        path,
        "/mc/oversea/api/v1/pay/consume"
            | "/mc/oversea/api/v1/couponsPay/consumeCoupon"
            | "/mc/oversea/api/v1/pay/genOrderId"
            | "/mc/oversea/api/v1/pay/process"
            | "/mc/oversea/api/v2/pay/vip/purchase"
    )
}
