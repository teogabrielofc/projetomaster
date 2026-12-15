# Multiplayer Master Server (Node/TypeScript — referência)

> **Nota:** o servidor de produção atual é o Rust em [`../server-rs`](../server-rs).
> Este diretório Node/TypeScript permanece como referência de contrato, schema
> Prisma/migrations e suíte de testes de integração.

Production-ready server for Multiplayer Master (Minecraft PE multiplayer platform).

## Features

- **Authentication**: Social login (Facebook, Twitter, Google), visitor accounts
- **Friend System**: Send/accept requests, search friends, friend list management
- **Game Management**: Create, join, leave games with real-time updates
- **Comments & Ratings**: Comment on games, reply to comments, like system
- **Payment System**: Balance management, order processing, VIP packages
- **Shop System**: Items, chests, and currency packages
- **Real-time Chat**: WebSocket support for chat and notifications
- **Feedback System**: User feedback collection
- **Production Ready**: Docker support, structured logging, error handling

## Tech Stack

- Node.js 18+ with TypeScript
- Express.js
- SQLite with Prisma ORM
- Winston for logging
- Socket.io for WebSocket
- Helmet, CORS for security
- Docker & Docker Compose

## Prerequisites

- Docker and Docker Compose installed
- Or Node.js 18+ and npm

## Quick Start (Docker)

1. Clone the repository:
```bash
git clone <repository-url>
cd server
```

2. Configure environment variables:
```bash
cp .env.example .env
```

3. Start the server:
```bash
docker-compose up -d
```

4. The server will be available at `http://localhost:3000`

## Quick Start (Local)

1. Install dependencies:
```bash
npm install
```

2. Set up environment variables:
```bash
cp .env.example .env
```

3. Generate Prisma client:
```bash
npm run prisma:generate
```

4. Run database migrations:
```bash
npm run prisma:migrate
```

5. Start the server in development mode:
```bash
npm run dev
```

Or in production mode:
```bash
npm run build
npm start
```

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| PORT | Server port | 3000 |
| NODE_ENV | Environment (development/production) | development |
| DATABASE_URL | Database connection string | file:./dev.db |
| JWT_SECRET | JWT secret key | (change in production) |
| RONGCLOUD_APP_KEY | RongCloud app key | pkfcgjstfpu88 |
| RONGCLOUD_APP_SECRET | RongCloud app secret | (configure) |
| JPUSH_APP_KEY | JPush app key | f0c0853a9ce94e6b90e07869 |
| JPUSH_MASTER_SECRET | JPush master secret | (configure) |

## API Endpoints

### Authentication

- `POST /api/m/mc/v4/user/login_facebook` - Login with Facebook
- `POST /api/m/mc/v4/user/login_twitter` - Login with Twitter
- `POST /api/m/mc/v4/user/login_google` - Login with Google
- `POST /api/auth` - Generic authentication
- `POST /api/visitor` - Create visitor account
- `POST /api/m/mc/v4/user/loginedInfo` - Get logged user info
- `POST /api/m/mc/v4/user/updateOnlineNickName` - Update nickname
- `POST /api/m/mc/v4/user/updateFace` - Update avatar
- `POST /api/account/update` - Update account
- `POST /api/m/mc/v4/push/getPushToken` - Get push token

### Friends

- `POST /friend_list` - Get friend list
- `POST /searchFriends` - Search friends
- `POST /friend_application` - Send friend request
- `POST /friend_accept` - Accept friend request
- `POST /friend_refuse` - Refuse friend request
- `POST /friend_del` - Delete friend
- `POST /person_info` - Get person info

### Games

- `POST /api/game/list` - List games
- `GET /api/m/mc/v6/1/getMcOnlineRes-1.html?gameId={id}` - Get game resources
- `POST /setQueueUid` - Set queue UID
- `POST /api/game/create` - Create game
- `POST /api/game/join` - Join game
- `POST /api/game/leave` - Leave game
- `POST /api/game/status` - Update game status

### Comments

- `POST /comments/m/mc/v6/comment/getCommentForMutiplayer` - Get comments
- `POST /comments/m/mc/v6/comment/getCommentDetailForMutiplayer` - Get comment details
- `POST /comments/m/mc/v6/commitCommentForMutiplayer` - Post comment
- `POST /comments/m/mc/v6/commitReCommentForMutiplayer` - Reply comment
- `POST /api/comment/like` - Like comment
- `DELETE /api/comment/:commentId` - Delete comment
- `DELETE /api/reply/:replyId` - Delete reply

### Payment

- `GET /mc/oversea/api/v1/mutiplayerPay/packageList` - Get packages
- `POST /mc/oversea/api/v2/mutiplayerPay/vip/packages` - Get VIP packages
- `GET /mc/oversea/api/v1/pay/balance` - Get balance
- `GET /mc/oversea/api/v1/couponsPay/balance` - Get coupon balance
- `POST /mc/oversea/api/v1/pay/consume` - Consume item
- `POST /mc/oversea/api/v1/couponsPay/consumeCoupon` - Consume coupon
- `POST /mc/oversea/api/v1/pay/genOrderId` - Generate order
- `GET /mc/oversea/api/v1/pay/queryOrder?orderId={id}` - Query order
- `GET /mc/oversea/api/v1/history/list` - Get order history
- `POST /mc/oversea/api/v1/pay/process` - Process payment
- `POST /mc/oversea/api/v2/pay/vip/purchase` - Purchase VIP package

### Shop

- `GET /mc/oversea/api/v1/mutiplayerMarket/scopeList` - Get shop categories
- `GET /mc/oversea/api/v1/mutiplayerMarket/chestList` - Get chests
- `GET /mc/oversea/api/v1/mutiplayerMarket/items` - Get items
- `GET /mc/oversea/api/v1/mutiplayerMarket/item/:itemId` - Get item details

### System

- `GET /api/guide/get.do` - Get guide
- `POST /api/notice/list.do` - Get notices
- `GET /api/onlineParam/list.do` - Get online parameters
- `POST /api/exceptionReport/v1/exceptionReport` - Report exception

### Feedback

- `POST /insert_user_feedback` - Submit feedback
- `GET /api/feedback/:feedbackId` - Get feedback
- `GET /api/feedback/user/list` - Get user feedbacks
- `GET /api/feedback/all` - Get all feedbacks

## API Response Format

All API responses follow this format:

```json
{
  "code": 200,
  "msg": "success",
  "data": { /* response data */ }
}
```

## Example Requests

### Login with Google

```bash
curl -X POST http://localhost:3000/api/m/mc/v4/user/login_google \
  -H "Content-Type: application/json" \
  -d '{
    "googleId": "google-user-id",
    "email": "user@example.com",
    "name": "John Doe",
    "avatarUrl": "https://example.com/avatar.jpg"
  }'
```

### Create a Game

```bash
curl -X POST http://localhost:3000/api/game/create \
  -H "Content-Type: application/json" \
  -H "mcboxkey: your-mcbox-key" \
  -d '{
    "name": "My Awesome Game",
    "game_mode": "survival",
    "game_map": "world",
    "max_players": 10,
    "password": "1234"
  }'
```

### Get Friend List

```bash
curl -X POST http://localhost:3000/friend_list \
  -H "Content-Type: application/json" \
  -H "mcboxkey: your-mcbox-key" \
  -d '{
    "userId": "user-id",
    "listType": "all"
  }'
```

## WebSocket Events

### Client to Server

- `join_room` - Join a chat room
- `leave_room` - Leave a chat room
- `send_message` - Send a message
- `friend_request` - Send friend request notification
- `game_invite` - Send game invite notification

### Server to Client

- `receive_message` - Receive a message
- `receive_friend_request` - Receive friend request
- `receive_game_invite` - Receive game invite

### WebSocket Connection

```javascript
const io = require('socket.io-client');
const socket = io('http://localhost:8080');

socket.on('connect', () => {
  console.log('Connected to server');
});

socket.emit('join_room', {
  room: 'game-123',
  userId: 'user-123'
});

socket.emit('send_message', {
  room: 'game-123',
  userId: 'user-123',
  nickname: 'John',
  message: 'Hello!'
});

socket.on('receive_message', (data) => {
  console.log('Received:', data);
});
```

## Android App Integration

### 1. Update API Base URL

In your Android app, update the API base URL to point to your server:

```kotlin
const val BASE_URL = "http://your-server-ip:3000"
```

### 2. Authentication Flow

1. Call login endpoint with social ID
2. Receive `mcbox_key` in response
3. Store `mcbox_key` locally
4. Include `mcbox_key` header in all authenticated requests

### 3. Example Retrofit Setup

```kotlin
val okHttpClient = OkHttpClient.Builder()
    .addInterceptor { chain ->
        val request = chain.request().newBuilder()
            .addHeader("mcboxkey", storedMcboxKey)
            .build()
        chain.proceed(request)
    }
    .build()

val retrofit = Retrofit.Builder()
    .baseUrl(BASE_URL)
    .client(okHttpClient)
    .addConverterFactory(GsonConverterFactory.create())
    .build()
```

## Database Schema

The database uses SQLite with the following main models:

- **User**: User accounts and profiles
- **UserSession**: Authentication sessions
- **UserBalance**: User balances and currency
- **Game**: Game rooms and sessions
- **GamePlayer**: Player-game relationships
- **Friend**: Friend relationships
- **FriendRequest**: Pending friend requests
- **Order**: Payment orders
- **Package**: Shop packages
- **VIPPackage**: VIP subscriptions
- **Comment**: Game comments
- **CommentReply**: Comment replies
- **Feedback**: User feedback

## Project Structure

```
server/
├── src/
│   ├── config/           # Configuration files
│   ├── controllers/      # Route controllers
│   ├── middleware/       # Express middleware
│   ├── routes/           # API routes
│   ├── services/         # Business logic
│   ├── types/            # TypeScript types
│   ├── utils/            # Utility functions
│   └── index.ts          # Application entry
├── prisma/
│   ├── schema.prisma     # Database schema
│   └── migrations/       # Database migrations
├── logs/                 # Application logs
├── Dockerfile            # Docker configuration
├── docker-compose.yml    # Docker Compose configuration
├── package.json          # Node.js dependencies
├── tsconfig.json         # TypeScript configuration
└── .env.example          # Environment variables template
```

## Development

### Generate Prisma Client

```bash
npm run prisma:generate
```

### Create Database Migration

```bash
npm run prisma:migrate
```

### View Database

```bash
npm run prisma:studio
```

### Run in Development Mode

```bash
npm run dev
```

### Build for Production

```bash
npm run build
```

### Run Type Check

```bash
npm run typecheck
```

### Run Lint

```bash
npm run lint
```

## Production Deployment

### Docker Deployment

1. Build and start containers:
```bash
docker-compose up -d
```

2. View logs:
```bash
docker-compose logs -f
```

3. Stop containers:
```bash
docker-compose down
```

### Environment Variables for Production

Make sure to set secure values for:
- `JWT_SECRET` - Use a strong, random secret
- `RONGCLOUD_APP_SECRET` - Your RongCloud app secret
- `JPUSH_MASTER_SECRET` - Your JPush master secret

## Monitoring & Logging

Logs are stored in the `logs/` directory:
- `combined.log` - All logs
- `error.log` - Error logs only

## Security Features

- Helmet.js for HTTP header security
- CORS for cross-origin resource sharing
- Rate limiting on sensitive endpoints
- Input validation
- SQL injection prevention (Prisma ORM)
- Secure password handling

## License

MIT

## Support

For issues and questions, please open an issue on GitHub.
