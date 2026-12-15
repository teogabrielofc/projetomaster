use chrono::NaiveDateTime;
use serde_json::{json, Value};
use sqlx::FromRow;

pub fn iso(dt: &NaiveDateTime) -> String {
    dt.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}
pub fn iso_opt(dt: &Option<NaiveDateTime>) -> Value {
    match dt {
        Some(v) => Value::String(iso(v)),
        None => Value::Null,
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct User {
    pub id: String,
    pub uid: String,
    pub nickname: Option<String>,
    pub avatar_url: Option<String>,
    pub sex: Option<i32>,
    pub email: Option<String>,
    pub device_info: Option<String>,
    pub vip_level: i32,
    pub vip_expire_date: Option<NaiveDateTime>,
    pub created_at: NaiveDateTime,
}

impl User {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "uid": self.uid,
            "nickname": self.nickname,
            "avatar_url": self.avatar_url,
            "sex": self.sex,
            "email": self.email,
            "device_info": self.device_info,
            "vip_level": self.vip_level,
            "vip_expire_date": iso_opt(&self.vip_expire_date),
            "created_at": iso(&self.created_at),
        })
    }
    pub fn brief_json(&self) -> Value {
        json!({
            "id": self.id,
            "uid": self.uid,
            "nickname": self.nickname,
            "avatar_url": self.avatar_url,
        })
    }
    pub fn comment_user_json(&self) -> Value {
        json!({
            "id": self.id,
            "uid": self.uid,
            "nickname": self.nickname,
            "avatar_url": self.avatar_url,
        })
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct UserSession {
    pub id: String,
    pub user_id: String,
    pub token: Option<String>,
    pub im_token: Option<String>,
    pub mcbox_key: Option<String>,
    pub device_id: Option<String>,
    pub created_at: NaiveDateTime,
    pub expires_at: Option<NaiveDateTime>,
}

impl UserSession {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "user_id": self.user_id,
            "token": self.token,
            "im_token": self.im_token,
            "mcbox_key": self.mcbox_key,
            "device_id": self.device_id,
            "created_at": iso(&self.created_at),
            "expires_at": iso_opt(&self.expires_at),
        })
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct UserBalance {
    pub id: String,
    pub user_id: String,
    pub balance: f64,
    pub coupon_balance: f64,
    pub currency: String,
}

impl UserBalance {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "user_id": self.user_id,
            "balance": self.balance,
            "coupon_balance": self.coupon_balance,
            "currency": self.currency,
        })
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct Game {
    pub id: String,
    pub game_id: String,
    pub legacy_game_id: Option<i32>,
    pub name: String,
    pub creator_id: String,
    pub game_mode: Option<String>,
    pub game_ver: Option<String>,
    pub game_map: Option<String>,
    pub max_players: i32,
    pub current_players: i32,
    pub locked: i32,
    pub locked_player_ids: Vec<i32>,
    pub errcnt: i32,
    pub reported_times: i32,
    pub password: Option<String>,
    pub status: String,
    pub ip: Option<String>,
    pub port: Option<i32>,
    pub udp_ip: Option<String>,
    pub udp_port: Option<i32>,
    pub created_at: NaiveDateTime,
}

impl Game {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "game_id": self.game_id,
            "legacy_game_id": self.legacy_game_id,
            "name": self.name,
            "creator_id": self.creator_id,
            "game_mode": self.game_mode,
            "game_ver": self.game_ver,
            "game_map": self.game_map,
            "max_players": self.max_players,
            "current_players": self.current_players,
            "locked": self.locked,
            "locked_player_ids": self.locked_player_ids,
            "errcnt": self.errcnt,
            "reported_times": self.reported_times,
            "password": self.password,
            "status": self.status,
            "ip": self.ip,
            "port": self.port,
            "udp_ip": self.udp_ip,
            "udp_port": self.udp_port,
            "created_at": iso(&self.created_at),
        })
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct GamePlayerRow {
    pub id: String,
    pub game_id: String,
    pub user_id: String,
    pub role: String,
    pub state: String,
    pub joined_at: NaiveDateTime,
}

#[derive(Clone, Debug, FromRow)]
pub struct GamePlayerWithUser {
    pub id: String,
    pub game_id: String,
    pub user_id: String,
    pub role: String,
    pub state: String,
    pub joined_at: NaiveDateTime,
    // user fields
    pub u_id: String,
    pub u_uid: String,
    pub u_nickname: Option<String>,
    pub u_avatar_url: Option<String>,
}

impl GamePlayerWithUser {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "game_id": self.game_id,
            "user_id": self.user_id,
            "role": self.role,
            "state": self.state,
            "joined_at": iso(&self.joined_at),
            "user": {
                "id": self.u_id,
                "uid": self.u_uid,
                "nickname": self.u_nickname,
                "avatar_url": self.u_avatar_url,
            }
        })
    }
    pub fn player_user(&self) -> User {
        User {
            id: self.u_id.clone(),
            uid: self.u_uid.clone(),
            nickname: self.u_nickname.clone(),
            avatar_url: self.u_avatar_url.clone(),
            sex: None,
            email: None,
            device_info: None,
            vip_level: 0,
            vip_expire_date: None,
            created_at: chrono::NaiveDateTime::UNIX_EPOCH,
        }
    }
}

#[derive(Clone, Debug)]
pub struct GameWithCreator {
    pub game: Game,
    pub creator: Option<User>,
}

impl GameWithCreator {
    pub fn to_json(&self) -> Value {
        let mut obj = self.game.to_json();
        if let Some(map) = obj.as_object_mut() {
            if let Some(c) = &self.creator {
                map.insert("creator".into(), c.brief_json());
            }
        }
        obj
    }
}

#[derive(Clone, Debug)]
pub struct GameFull {
    pub game: Game,
    pub creator: Option<User>,
    pub players: Vec<GamePlayerWithUser>,
}

impl GameFull {
    pub fn to_json(&self) -> Value {
        let mut obj = self.game.to_json();
        if let Some(map) = obj.as_object_mut() {
            if let Some(c) = &self.creator {
                map.insert("creator".into(), c.brief_json());
            }
            map.insert(
                "players".into(),
                Value::Array(self.players.iter().map(|p| p.to_json()).collect()),
            );
        }
        obj
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct Package {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub price: f64,
    pub props_id: Option<String>,
    pub count: Option<i32>,
    pub package_type: Option<String>,
}

impl Package {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "price": self.price,
            "props_id": self.props_id,
            "count": self.count,
            "package_type": self.package_type,
        })
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct VipPackage {
    pub id: String,
    pub name: String,
    pub price: f64,
    pub duration: i32,
    pub benefits: Option<String>,
}

#[derive(Clone, Debug, FromRow)]
pub struct Order {
    pub id: String,
    pub order_id: String,
    pub user_id: String,
    #[sqlx(rename = "type")]
    pub order_type: String,
    pub price: f64,
    pub props_id: Option<String>,
    pub count: Option<i32>,
    pub package_id: Option<String>,
    pub currency: String,
    pub status: String,
    pub created_at: NaiveDateTime,
}

#[derive(Clone, Debug, FromRow)]
pub struct CommentRow {
    pub id: String,
    pub user_id: String,
    pub game_id: String,
    pub content: String,
    pub likes: i32,
    pub created_at: NaiveDateTime,
}

impl CommentRow {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "user_id": self.user_id,
            "game_id": self.game_id,
            "content": self.content,
            "likes": self.likes,
            "created_at": iso(&self.created_at),
        })
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct CommentReplyRow {
    pub id: String,
    pub comment_id: String,
    pub user_id: String,
    pub content: String,
    pub created_at: NaiveDateTime,
    // user fields
    pub u_id: String,
    pub u_uid: String,
    pub u_nickname: Option<String>,
    pub u_avatar_url: Option<String>,
}

impl CommentReplyRow {
    pub fn user(&self) -> User {
        User {
            id: self.u_id.clone(),
            uid: self.u_uid.clone(),
            nickname: self.u_nickname.clone(),
            avatar_url: self.u_avatar_url.clone(),
            sex: None,
            email: None,
            device_info: None,
            vip_level: 0,
            vip_expire_date: None,
            created_at: chrono::NaiveDateTime::UNIX_EPOCH,
        }
    }
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "comment_id": self.comment_id,
            "user_id": self.user_id,
            "content": self.content,
            "created_at": iso(&self.created_at),
            "user": {
                "id": self.u_id,
                "uid": self.u_uid,
                "nickname": self.u_nickname,
                "avatar_url": self.u_avatar_url,
            }
        })
    }
}

#[derive(Clone, Debug)]
pub struct CommentFull {
    pub comment: CommentRow,
    pub user: User,
    pub replies: Vec<CommentReplyRow>,
}

impl CommentFull {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.comment.id,
            "user_id": self.comment.user_id,
            "game_id": self.comment.game_id,
            "content": self.comment.content,
            "likes": self.comment.likes,
            "created_at": iso(&self.comment.created_at),
            "user": self.user.comment_user_json(),
            "replies": self.replies.iter().map(|r| r.to_json()).collect::<Vec<_>>(),
        })
    }
}

#[derive(Clone, Debug, FromRow)]
pub struct Feedback {
    pub id: String,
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
    pub created_at: NaiveDateTime,
}

impl Feedback {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "user_id": self.user_id,
            "app_type": self.app_type,
            "feedback_type": self.feedback_type,
            "box_id": self.box_id,
            "nickname": self.nickname,
            "content": self.content,
            "game_version": self.game_version,
            "product_version": self.product_version,
            "android_version": self.android_version,
            "device_name": self.device_name,
            "email": self.email,
            "country": self.country,
            "language": self.language,
            "network": self.network,
            "imei": self.imei,
            "ip": self.ip,
            "created_at": iso(&self.created_at),
        })
    }
}
