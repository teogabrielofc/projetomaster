# Project Structure Summary

Complete file structure and description of the Multiplayer Master Server.

## Directory Tree

```
server/
├── prisma/
│   ├── schema.prisma                 # Database schema
│   ├── seed.ts                       # Database seed script
│   └── migrations/
│       └── 20240101000000_init/
│           └── migration.sql         # Initial database migration
│
├── src/
│   ├── config/
│   │   └── index.ts                  # Application configuration
│   │
│   ├── controllers/                  # API request handlers
│   │   ├── authController.ts         # Authentication endpoints
│   │   ├── commentController.ts      # Comment system
│   │   ├── feedbackController.ts     # Feedback system
│   │   ├── friendController.ts       # Friend system
│   │   ├── gameController.ts        # Game management
│   │   ├── paymentController.ts     # Payment system
│   │   ├── shopController.ts        # Shop system
│   │   └── systemController.ts      # System endpoints
│   │
│   ├── middleware/                   # Express middleware
│   │   ├── auth.ts                 # Authentication middleware
│   │   ├── errorHandler.ts         # Error handling
│   │   ├── rateLimiter.ts          # Rate limiting
│   │   └── requestLogger.ts        # Request logging
│   │
│   ├── routes/                      # API route definitions
│   │   ├── authRoutes.ts           # Authentication routes
│   │   ├── commentRoutes.ts        # Comment routes
│   │   ├── feedbackRoutes.ts       # Feedback routes
│   │   ├── friendRoutes.ts         # Friend routes
│   │   ├── gameRoutes.ts          # Game routes
│   │   ├── paymentRoutes.ts       # Payment routes
│   │   ├── shopRoutes.ts          # Shop routes
│   │   └── systemRoutes.ts        # System routes
│   │
│   ├── services/                    # Business logic
│   │   ├── authService.ts         # Authentication service
│   │   ├── balanceService.ts       # Balance management
│   │   ├── commentService.ts      # Comment service
│   │   ├── feedbackService.ts     # Feedback service
│   │   ├── friendService.ts       # Friend service
│   │   ├── gameService.ts        # Game service
│   │   ├── paymentService.ts     # Payment service
│   │   ├── shopService.ts        # Shop service
│   │   └── systemService.ts      # System service
│   │
│   ├── types/
│   │   └── index.ts              # TypeScript type definitions
│   │
│   ├── utils/
│   │   ├── helpers.ts            # Helper functions
│   │   ├── logger.ts             # Winston logger
│   │   └── response.ts           # Response utilities
│   │
│   └── index.ts                   # Application entry point
│
├── logs/                           # Application logs (auto-created)
│   ├── combined.log
│   └── error.log
│
├── .dockerignore                   # Docker ignore rules
├── .env.example                    # Environment variables template
├── .gitignore                      # Git ignore rules
├── API.md                          # API endpoints documentation
├── DEPLOYMENT.md                   # Deployment guide
├── Dockerfile                      # Docker configuration
├── docker-compose.yml              # Docker Compose configuration
├── package.json                    # Node.js dependencies
├── README.md                       # Project documentation
├── setup.bat                       # Windows setup script
└── setup.sh                        # Linux/Mac setup script
```

## File Count by Category

| Category | Files |
|----------|-------|
| Controllers | 8 |
| Services | 8 |
| Routes | 8 |
| Middleware | 4 |
| Types | 1 |
| Utils | 3 |
| Config | 1 |
| Main | 1 |
| Prisma | 3 |
| Documentation | 3 |
| Configuration | 5 |
| Setup Scripts | 2 |
| **Total** | **47** |

## File Descriptions

### Core Application Files

#### `src/index.ts`
Main application entry point. Sets up Express server, Socket.io, middleware, and routes.

#### `src/config/index.ts`
Central configuration management for environment variables and app settings.

#### `src/types/index.ts`
TypeScript type definitions for all data models and API responses.

### Controllers (8 files)

Each controller handles requests for a specific domain:
- **authController.ts**: Social login, visitor accounts, user profile management
- **commentController.ts**: Comments, replies, likes
- **feedbackController.ts**: User feedback submission and retrieval
- **friendController.ts**: Friend requests, search, list management
- **gameController.ts**: Game creation, joining, leaving, status updates
- **paymentController.ts**: Balance, orders, VIP purchases
- **shopController.ts**: Shop items, chests, categories
- **systemController.ts**: Guide, notices, parameters, exception reporting

### Services (8 files)

Business logic layer:
- **authService.ts**: User and session management
- **balanceService.ts**: Balance tracking and transactions
- **commentService.ts**: Comment CRUD operations
- **feedbackService.ts**: Feedback management
- **friendService.ts**: Friend relationships
- **gameService.ts**: Game room management
- **paymentService.ts**: Payment processing
- **shopService.ts**: Shop inventory
- **systemService.ts**: System information

### Routes (8 files)

API route definitions mapping endpoints to controllers.

### Middleware (4 files)

- **auth.ts**: Token/mcbox key validation
- **errorHandler.ts**: Error handling middleware
- **rateLimiter.ts**: Request rate limiting
- **requestLogger.ts**: HTTP request logging

### Utilities (3 files)

- **helpers.ts**: Token generation, validation utilities
- **logger.ts**: Winston logger configuration
- **response.ts**: Response formatting utilities

### Prisma Files

- **schema.prisma**: Database schema with 13 models
- **seed.ts**: Initial data seeding script
- **migrations/**: Database migration files

### Configuration Files

- **package.json**: NPM dependencies and scripts
- **tsconfig.json**: TypeScript configuration
- **Dockerfile**: Docker image build instructions
- **docker-compose.yml**: Multi-container Docker setup
- **.env.example**: Environment variable template
- **.gitignore**: Git ignore patterns
- **.dockerignore**: Docker ignore patterns

### Documentation

- **README.md**: Main project documentation
- **API.md**: Complete API endpoints reference
- **DEPLOYMENT.md**: Deployment guide and best practices

### Setup Scripts

- **setup.sh**: Linux/Mac automated setup
- **setup.bat**: Windows automated setup

## Database Models (13 tables)

1. **users** - User accounts
2. **user_sessions** - Authentication sessions
3. **user_balances** - User balances and currency
4. **games** - Game rooms
5. **game_players** - Player-game relationships
6. **friends** - Friend relationships
7. **friend_requests** - Pending friend requests
8. **orders** - Payment orders
9. **packages** - Shop packages
10. **vip_packages** - VIP subscriptions
11. **comments** - Game comments
12. **comment_replies** - Comment replies
13. **feedbacks** - User feedback

## API Endpoints Summary

| Category | Endpoints |
|----------|-----------|
| Authentication | 10 |
| Friends | 7 |
| Games | 7 |
| Comments | 7 |
| Payment | 11 |
| Shop | 4 |
| System | 4 |
| Feedback | 4 |
| Health | 1 |
| **Total** | **55** |

## Features Implemented

### ✅ Core Features
- [x] User authentication (social login, visitor accounts)
- [x] Session management
- [x] User profile management
- [x] Friend system (requests, search, list)
- [x] Game management (create, join, leave, update)
- [x] Comment system (post, reply, like)
- [x] Payment processing
- [x] Balance management
- [x] VIP system
- [x] Shop system
- [x] Feedback collection
- [x] Real-time chat (WebSocket)
- [x] Notifications (WebSocket)

### ✅ Security Features
- [x] Helmet.js for HTTP header security
- [x] CORS configuration
- [x] Rate limiting (API, Auth, Payment)
- [x] Input validation
- [x] SQL injection prevention (Prisma ORM)
- [x] Secure token generation

### ✅ Development Features
- [x] TypeScript for type safety
- [x] Winston structured logging
- [x] Error handling middleware
- [x] Request logging
- [x] Prisma ORM for database
- [x] Hot reload in development

### ✅ Production Features
- [x] Docker support
- [x] Docker Compose for deployment
- [x] Multi-stage Docker builds
- [x] Environment variable configuration
- [x] Health check endpoint
- [x] Database migrations
- [x] Database seeding

### ✅ Documentation
- [x] Complete README
- [x] API documentation
- [x] Deployment guide
- [x] Setup scripts

## Technology Stack

| Component | Technology | Version |
|-----------|------------|---------|
| Runtime | Node.js | 18+ |
| Language | TypeScript | 5.3+ |
| Framework | Express.js | 4.18+ |
| Database | SQLite | - |
| ORM | Prisma | 5.7+ |
| WebSocket | Socket.io | 4.6+ |
| Logging | Winston | 3.11+ |
| Security | Helmet, CORS | Latest |
| Rate Limiting | express-rate-limit | 7.1+ |
| Docker | Docker | 20.10+ |
| Docker Compose | Docker Compose | 2.0+ |

## Quick Start Commands

### Docker (Recommended)
```bash
docker-compose up -d
```

### Manual
```bash
npm install
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
npm run dev
```

### Production
```bash
npm run build
NODE_ENV=production npm start
```

## Environment Variables Required

- `PORT` - Server port (default: 3000)
- `NODE_ENV` - Environment (development/production)
- `DATABASE_URL` - Database connection string
- `JWT_SECRET` - JWT signing key
- `RONGCLOUD_APP_KEY` - RongCloud app key
- `RONGCLOUD_APP_SECRET` - RongCloud secret
- `JPUSH_APP_KEY` - JPush app key
- `JPUSH_MASTER_SECRET` - JPush secret

## Next Steps

1. **Configure Environment**: Copy `.env.example` to `.env` and update values
2. **Start Server**: Run `docker-compose up -d` or follow manual setup
3. **Test API**: Visit `http://localhost:8080/health`
4. **Seed Data**: Run seed script to populate initial shop items
5. **Connect App**: Update Android app to use server URL
6. **Monitor**: Check logs in `./logs/` directory

## Support

For detailed information on specific features, see:
- **API Endpoints**: `API.md`
- **Deployment**: `DEPLOYMENT.md`
- **General Info**: `README.md`
