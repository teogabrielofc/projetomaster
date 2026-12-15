# API Endpoints Reference

Complete list of all API endpoints for Multiplayer Master Server.

**Base URL**: `http://your-server:3000`

**Response Format**:
```json
{
  "code": 200,
  "msg": "success",
  "data": { /* response data */ }
}
```

---

## Authentication

### POST `/api/m/mc/v4/user/login_facebook`
Login with Facebook account.

**Request Body**:
```json
{
  "facebookId": "string (required)",
  "email": "string (optional)",
  "name": "string (optional)",
  "avatarUrl": "string (optional)"
}
```

**Response**: LoginOnlineResponse

---

### POST `/api/m/mc/v4/user/login_twitter`
Login with Twitter account.

**Request Body**:
```json
{
  "twitterId": "string (required)",
  "email": "string (optional)",
  "name": "string (optional)",
  "avatarUrl": "string (optional)"
}
```

**Response**: LoginOnlineResponse

---

### POST `/api/m/mc/v4/user/login_google`
Login with Google account.

**Request Body**:
```json
{
  "googleId": "string (required)",
  "email": "string (optional)",
  "name": "string (optional)",
  "avatarUrl": "string (optional)"
}
```

**Response**: LoginOnlineResponse

---

### POST `/api/auth`
Generic authentication.

**Request Body**:
```json
{
  "uid": "string (optional)",
  "deviceId": "string (optional)"
}
```

**Response**: LoginOnlineResponse

---

### POST `/api/visitor`
Create a visitor account.

**Request Body**:
```json
{
  "deviceId": "string (optional)",
  "nickname": "string (optional)"
}
```

**Response**: LoginOnlineResponse

---

### POST `/api/m/mc/v4/user/loginedInfo`
Get logged-in user information.

**Request Body**:
```json
{
  "uid": "string (optional)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: BoxUserInfoResp

---

### POST `/api/m/mc/v4/user/updateOnlineNickName`
Update user nickname.

**Request Body**:
```json
{
  "nickname": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: User object

---

### POST `/api/m/mc/v4/user/updateFace`
Update user avatar.

**Request Body**:
```json
{
  "avatarUrl": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: User object

---

### POST `/api/account/update`
Update account information.

**Request Body**:
```json
{
  "nickname": "string (optional)",
  "avatar_url": "string (optional)",
  "email": "string (optional)",
  "sex": "number (optional)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: User object

---

### POST `/api/m/mc/v4/push/getPushToken`
Get push notification token.

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Token information

---

## Friends

### POST `/friend_list`
Get friend list.

**Request Body**:
```json
{
  "userId": "string (optional, defaults to current user)",
  "listType": "all | online | pending"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Array of FriendListInfo

---

### POST `/searchFriends`
Search for friends.

**Request Body**:
```json
{
  "searchKey": "string (required)",
  "start": "number (default: 0)",
  "rows": "number (default: 20)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Array of User objects

---

### POST `/friend_application`
Send friend request.

**Request Body**:
```json
{
  "friendId": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Friend request object

---

### POST `/friend_accept`
Accept friend request.

**Request Body**:
```json
{
  "friendId": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Friend object

---

### POST `/friend_refuse`
Refuse friend request.

**Request Body**:
```json
{
  "friendId": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Success message

---

### POST `/friend_del`
Delete friend.

**Request Body**:
```json
{
  "friendId": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Success message

---

### POST `/person_info`
Get person information.

**Request Body**:
```json
{
  "userId": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: User object

---

## Games

### POST `/api/game/list`
List available games.

**Request Body**:
```json
{
  "gameMode": "string (optional)",
  "gameVer": "string (optional)",
  "appVerCode": "string (optional)"
}
```

**Response**: Array of Game objects

---

### GET `/api/m/mc/v6/1/getMcOnlineRes-1.html?gameId={id}`
Get game resources.

**Parameters**: `gameId` (string, required)

**Response**: Game resources with server info

---

### POST `/setQueueUid`
Set queue UID.

**Request Body**:
```json
{
  "clientId": "string (optional)",
  "uid": "string (optional)"
}
```

**Response**: Queue status

---

### POST `/api/game/create`
Create a new game.

**Request Body**:
```json
{
  "name": "string (required)",
  "game_mode": "string (optional)",
  "game_map": "string (optional)",
  "max_players": "number (default: 10)",
  "password": "string (optional)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Game object

---

### POST `/api/game/join`
Join a game.

**Request Body**:
```json
{
  "gameId": "string (required)",
  "password": "string (optional)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Game object

---

### POST `/api/game/leave`
Leave a game.

**Request Body**:
```json
{
  "gameId": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Game object

---

### POST `/api/game/status`
Update game status.

**Request Body**:
```json
{
  "gameId": "string (required)",
  "status": "waiting | playing | finished"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Game object

---

## Comments

### POST `/comments/m/mc/v6/comment/getCommentForMutiplayer`
Get comments for a game.

**Request Body**:
```json
{
  "body": {
    "gameId": "string (required)",
    "page": "number (default: 1)",
    "pageSize": "number (default: 20)"
  }
}
```

**Response**: CommentListModel

---

### POST `/comments/m/mc/v6/comment/getCommentDetailForMutiplayer`
Get comment details.

**Request Body**:
```json
{
  "body": {
    "commentId": "string (required)"
  }
}
```

**Response**: Comment object with replies

---

### POST `/comments/m/mc/v6/commitCommentForMutiplayer`
Post a comment.

**Request Body**:
```json
{
  "body": {
    "gameId": "string (required)",
    "content": "string (required, max 500 chars)"
  }
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Comment object

---

### POST `/comments/m/mc/v6/commitReCommentForMutiplayer`
Reply to a comment.

**Request Body**:
```json
{
  "body": {
    "commentId": "string (required)",
    "content": "string (required, max 500 chars)"
  }
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: CommentReply object

---

### POST `/api/comment/like`
Like a comment.

**Request Body**:
```json
{
  "commentId": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Comment object

---

### DELETE `/api/comment/:commentId`
Delete a comment.

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Success message

---

### DELETE `/api/reply/:replyId`
Delete a reply.

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Success message

---

## Payment

### GET `/mc/oversea/api/v1/mutiplayerPay/packageList`
Get available packages.

**Response**: Array of Package objects

---

### POST `/mc/oversea/api/v2/mutiplayerPay/vip/packages`
Get VIP packages.

**Response**: Array of VIPPackage objects

---

### GET `/mc/oversea/api/v1/pay/balance`
Get user balance.

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: BalanceResponse

---

### GET `/mc/oversea/api/v1/couponsPay/balance`
Get user coupon balance.

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Coupon balance

---

### POST `/mc/oversea/api/v1/pay/consume`
Consume item from balance.

**Request Body**:
```json
{
  "propsId": "string (required)",
  "count": "number (required)",
  "currency": "string (default: USD)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Transaction result

---

### POST `/mc/oversea/api/v1/couponsPay/consumeCoupon`
Consume item from coupon balance.

**Request Body**:
```json
{
  "propsId": "string (required)",
  "count": "number (required)",
  "currency": "string (default: USD)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Transaction result

---

### POST `/mc/oversea/api/v1/pay/genOrderId`
Generate order for payment.

**Request Body**:
```json
{
  "type": "string (required)",
  "price": "number (required)",
  "propsId": "string (optional)",
  "propsCount": "number (optional)",
  "packageId": "string (optional)",
  "currency": "string (default: USD)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Order object

---

### GET `/mc/oversea/api/v1/pay/queryOrder`
Query order status.

**Parameters**: `orderId` (string, required)

**Response**: Order object

---

### GET `/mc/oversea/api/v1/history/list`
Get order history.

**Request Body**:
```json
{
  "uid": "string (optional)",
  "type": "string (optional)",
  "isFinish": "boolean (optional)",
  "queryType": "string (optional)",
  "offset": "number (default: 0)",
  "size": "number (default: 20)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Array of Order objects

---

### POST `/mc/oversea/api/v1/pay/process`
Process payment.

**Request Body**:
```json
{
  "orderId": "string (required)",
  "paymentMethod": "string (default: balance)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Payment result

---

### POST `/mc/oversea/api/v2/pay/vip/purchase`
Purchase VIP package.

**Request Body**:
```json
{
  "packageId": "string (required)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: VIP purchase result

---

## Shop

### GET `/mc/oversea/api/v1/mutiplayerMarket/scopeList`
Get shop categories.

**Response**: Array of category objects

---

### GET `/mc/oversea/api/v1/mutiplayerMarket/chestList`
Get available chests.

**Response**: Array of chest objects

---

### GET `/mc/oversea/api/v1/mutiplayerMarket/items`
Get shop items.

**Parameters**: `category` (string, optional)

**Response**: Array of Package objects

---

### GET `/mc/oversea/api/v1/mutiplayerMarket/item/:itemId`
Get item details.

**Parameters**: `itemId` (string, required)

**Response**: Package object

---

## System

### GET `/api/guide/get.do`
Get user guide.

**Response**: Guide object

---

### POST `/api/notice/list.do`
Get notices.

**Request Body**:
```json
{
  "area": "string (optional)"
}
```

**Response**: Array of notice objects

---

### GET `/api/onlineParam/list.do`
Get online parameters.

**Response**: Online parameters object

---

### POST `/api/exceptionReport/v1/exceptionReport`
Report exception.

**Request Body**:
```json
{
  "error_type": "string",
  "error_message": "string",
  "stack_trace": "string (optional)",
  "device_info": "string (optional)",
  "app_version": "string (optional)"
}
```

**Response**: Report confirmation

---

## Feedback

### POST `/insert_user_feedback`
Submit user feedback.

**Request Body**:
```json
{
  "app_type": "string (optional)",
  "feedback_type": "string (optional)",
  "box_id": "string (optional)",
  "nickname": "string (optional)",
  "content": "string (required)",
  "game_version": "string (optional)",
  "product_version": "string (optional)",
  "android_version": "string (optional)",
  "device_name": "string (optional)",
  "email": "string (optional)",
  "country": "string (optional)",
  "language": "string (optional)",
  "network": "string (optional)",
  "imei": "string (optional)",
  "ip": "string (optional)"
}
```

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Feedback object

---

### GET `/api/feedback/:feedbackId`
Get feedback by ID.

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Feedback object

---

### GET `/api/feedback/user/list`
Get user's feedbacks.

**Parameters**: `page` (number, default: 1), `pageSize` (number, default: 20)

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Array of Feedback objects

---

### GET `/api/feedback/all`
Get all feedbacks (admin).

**Parameters**: `page` (number, default: 1), `pageSize` (number, default: 20), `feedback_type` (string, optional), `app_type` (string, optional)

**Headers**: `mcboxkey` or `Authorization: Bearer <token>`

**Response**: Array of Feedback objects

---

## Health Check

### GET `/health`
Check server health.

**Response**:
```json
{
  "code": 200,
  "msg": "Server is healthy",
  "data": {
    "status": "ok",
    "timestamp": "ISO-8601 timestamp",
    "version": "1.0.0"
  }
}
```

---

## WebSocket Events

### Client → Server

- `join_room` - Join a room: `{ room: string, userId: string }`
- `leave_room` - Leave a room: `{ room: string, userId: string }`
- `send_message` - Send message: `{ room: string, userId: string, nickname: string, message: string }`
- `friend_request` - Send friend notification: `{ toUserId: string, fromUserId: string, fromNickname: string }`
- `game_invite` - Send game invite: `{ toUserId: string, fromUserId: string, gameId: string, gameName: string, fromNickname: string }`

### Server → Client

- `receive_message` - Receive message: `{ userId, nickname, message, timestamp }`
- `receive_friend_request` - Receive friend request: `{ fromUserId, fromNickname, timestamp }`
- `receive_game_invite` - Receive game invite: `{ fromUserId, fromNickname, gameId, gameName, timestamp }`

---

## Error Codes

| Code | Message |
|------|---------|
| 200 | Success |
| 400 | Bad Request |
| 401 | Unauthorized |
| 403 | Forbidden |
| 404 | Not Found |
| 429 | Too Many Requests |
| 500 | Internal Server Error |
