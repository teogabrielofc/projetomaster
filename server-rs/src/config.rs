use std::env;

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub pomelo_port: u16,
    pub node_env: String,
    pub database_url: String,
    pub room_auth_token_secret: String,
    pub signature_key: String,
    pub google_client_ids: Vec<String>,
    pub game_server_host: Option<String>,
    pub game_server_port: Option<u16>,
    pub game_room_host: Option<String>,
    pub game_room_port: u16,
}

fn env_u16(name: &str) -> Option<u16> {
    env::var(name).ok().and_then(|v| v.trim().parse::<u16>().ok())
}

impl Config {
    pub fn from_env() -> Self {
        let node_env = env::var("NODE_ENV").unwrap_or_else(|_| "development".into());
        let database_url = env::var("DATABASE_URL")
            .unwrap_or_else(|_| "postgresql://multiplayer:multiplayer_pass@127.0.0.1:5432/multiplayer_master".into());
        let room_auth_token_secret = env::var("ROOM_AUTH_TOKEN_SECRET").unwrap_or_default();
        let google_raw = env::var("GOOGLE_CLIENT_IDS")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| env::var("GOOGLE_CLIENT_ID").ok())
            .unwrap_or_default();
        let google_client_ids = google_raw
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        let port = env_u16("PORT").unwrap_or(3000);
        let pomelo_port = env_u16("GAME_POMELO_PORT")
            .or_else(|| env_u16("POMELO_PORT"))
            .unwrap_or(3010);
        let game_server_host = env::var("GAME_SERVER_HOST").ok().filter(|s| !s.trim().is_empty());
        let game_server_port = env_u16("GAME_SERVER_PORT");
        let game_room_host = env::var("GAME_ROOM_HOST").ok().filter(|s| !s.trim().is_empty());
        let game_room_port = env_u16("GAME_ROOM_PORT").unwrap_or(19132);
        let signature_key = env::var("SIGNATURE_KEY")
            .unwrap_or_else(|_| "KsUl8L9meIulSf8GZJJbQKlyOPFBDBBlpPCkGNjuB".into());

        Self {
            port,
            pomelo_port,
            node_env,
            database_url,
            room_auth_token_secret,
            signature_key,
            google_client_ids,
            game_server_host,
            game_server_port,
            game_room_host,
            game_room_port,
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.node_env == "production" && self.room_auth_token_secret.as_bytes().len() < 32 {
            return Err("ROOM_AUTH_TOKEN_SECRET must be configured with at least 32 bytes in production".into());
        }
        Ok(())
    }

    /// Mirrors the legacy env lookups used by buildLoginOnlineResponse.
    pub fn public_game_host(&self) -> String {
        env::var("GAME_SERVER_HOST").unwrap_or_else(|_| "127.0.0.1".into())
    }

    pub fn public_game_port(&self) -> u16 {
        env_u16("GAME_SERVER_PORT")
            .or_else(|| env_u16("POMELO_PORT"))
            .or_else(|| env_u16("PORT"))
            .unwrap_or(3000)
    }
}
