use chrono::{Duration, Utc};
use serde_json::json;

use crate::models::{Order, User};
use crate::util::*;

fn sample_user() -> User {
    User {
        id: "internal-1".into(),
        uid: "local_abc".into(),
        nickname: Some("Teo".into()),
        avatar_url: Some("https://example.test/a.png".into()),
        sex: Some(1),
        email: None,
        device_info: None,
        vip_level: 0,
        vip_expire_date: None,
        created_at: chrono::DateTime::UNIX_EPOCH.naive_utc(),
    }
}

#[test]
fn legacy_encrypted_payload_roundtrips_like_the_apk() {
    let payload = json!({"code": 200, "msg": "success", "result": {"token": "abc"}});
    let encoded = encrypt_legacy_payload(&payload);
    let mut bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &encoded).unwrap();
    for i in (0..bytes.len()).rev() {
        let key_index = (bytes.len() - 1 - i) % LEGACY_RESPONSE_KEY.len();
        bytes[i] ^= LEGACY_RESPONSE_KEY[key_index];
    }
    let decoded: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(decoded, payload);
    assert!(encrypt_legacy_payload(&payload).matches('/').count() == 0);
}

#[test]
fn legacy_comment_aes_roundtrips() {
    let payload = json!({"gameId": 12345, "index": 11, "pageSize": 10});
    let cipher = encrypt_legacy_comment_result(&payload);
    assert_eq!(cipher, cipher.to_uppercase());
    let decoded = decrypt_legacy_comment_body(&cipher).unwrap();
    assert_eq!(decoded, payload);
    let empty = json!({});
    let cipher_empty = encrypt_legacy_comment_result(&empty);
    assert_eq!(decrypt_legacy_comment_body(&cipher_empty).unwrap(), empty);
}

#[test]
fn room_auth_tokens_are_hs256_and_reject_tampering() {
    let secret = "0123456789abcdef0123456789abcdef";
    let now = Utc::now().naive_utc();
    let future = now + Duration::seconds(300);
    let token = issue_room_auth_token("user-1", "session-1", &Some(future), secret, now).unwrap();
    let claims = verify_room_auth_token(&token, secret, now).unwrap();
    assert_eq!(claims.sub, "user-1");
    assert_eq!(claims.sid, "session-1");
    assert_eq!(claims.exp, future.and_utc().timestamp());
    assert!(verify_room_auth_token(&format!("{}x", &token[..token.len() - 1]), secret, now).is_err());
    assert!(verify_room_auth_token("not.a.jwt", secret, now).is_err());
    assert!(issue_room_auth_token("u", "s", &Some(now), secret, now).is_err());
    assert!(issue_room_auth_token("u", "s", &None, secret, now).is_err());
    assert!(issue_room_auth_token("u", "s", &Some(future), "short", now).is_err());
}

#[test]
fn legacy_identifiers_are_stable_and_match_contract_bounds() {
    for key in ["local_abc", "GAME123", "ROOM12345678", "springfield"] {
        let id = legacy_numeric_id(key);
        assert!(id >= 1 && id <= 999_999_999, "id out of bounds for {key}: {id}");
        assert_eq!(id, legacy_numeric_id(key));
    }
    assert_eq!(legacy_numeric_id("GAME123"), 123);
    assert_eq!(legacy_numeric_id("abc12def345"), 12345);
    assert_eq!(legacy_user_id_from_value(&json!(123)), 123);
    assert_eq!(legacy_user_id_from_value(&json!("456")), 456);
    assert_eq!(legacy_user_id_from_value(&json!("0")), stable_legacy_user_id("0"));
    assert_eq!(legacy_user_id_from_value(&json!(null)), stable_legacy_user_id("anonymous"));
}

#[test]
fn user_simple_and_box_response_match_legacy_fields() {
    let user = sample_user();
    let simple = format_user_simple(&user);
    assert_eq!(simple["yyuid"], "local_abc");
    assert_eq!(simple["onlineNickName"], "Teo");
    assert_eq!(simple["vipIsExpire"], false);
    assert_eq!(simple["vipLevel"], FREE_VIP_LEVEL);
    assert_eq!(simple["vipType"], 1);
    assert_eq!(simple["expireDay"], FREE_VIP_DAYS);
    assert!(simple["vipExpireDate"].as_str().map(|s| !s.is_empty()).unwrap_or(false));
    let id = simple["userId"].as_i64().unwrap();
    assert!(id > 0 && id < 1_000_000_000);
    assert_eq!(format_user_simple(&user)["userId"], id);
    let resp = build_box_user_info_response(&user, None, 0);
    assert_eq!(resp["code"], 200);
    assert_eq!(resp["result"]["token"], "");
}

#[test]
fn payment_legacy_order_uses_cents_and_status_codes() {
    let order = Order {
        id: "id".into(), order_id: "ORD1".into(), user_id: "u".into(),
        order_type: "coins".into(), price: 0.99, props_id: Some("coins_1000".into()),
        count: Some(1), package_id: None, currency: "USD".into(), status: "pending".into(),
        created_at: chrono::DateTime::UNIX_EPOCH.naive_utc(),
    };
    let legacy = to_legacy_order(&order);
    assert_eq!(legacy["hebiPrice"], 99);
    assert_eq!(legacy["status"], 0);
    assert_eq!(legacy["product"], "coins_1000");
}

#[test]
fn js_number_and_parse_int_coercions_follow_javascript() {
    assert_eq!(js_number(&json!("")), 0.0);
    assert!(js_number(&json!("abc")).is_nan());
    assert_eq!(js_number(&json!(true)), 1.0);
    assert_eq!(js_parse_int(&json!("12abc")), Some(12.0));
    assert_eq!(js_parse_int(&json!("-3.9")), Some(-3.0));
    assert_eq!(js_parse_int(&json!("abc")), None);
    assert_eq!(js_num_to_string(0.99), "0.99");
    assert_eq!(js_num_to_string(100.0), "100");
}
