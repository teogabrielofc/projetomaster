# 🚀 Quick Start Guide

Get your Multiplayer Master server running in 5 minutes!

## Prerequisites
- Docker installed (recommended) OR Node.js 18+
- Terminal/Command Prompt

## 5-Minute Setup

### Step 1: Navigate to Server Directory
```bash
cd server
```

### Step 2: Configure Environment

**Linux/Mac:**
```bash
cp .env.example .env
nano .env
```

**Windows:**
```cmd
copy .env.example .env
notepad .env
```

**Update these values in .env:**
- `JWT_SECRET` - Generate secure key: `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`
- `RONGCLOUD_APP_SECRET` - Your actual secret (or leave as is for testing)
- `JPUSH_MASTER_SECRET` - Your actual secret (or leave as is for testing)

### Step 3: Start Server

**Option A: Docker (Recommended)**
```bash
docker-compose up -d
```

**Option B: Setup Script**
```bash
# Windows
setup.bat

# Linux/Mac
chmod +x setup.sh
./setup.sh
```

**Option C: Manual**
```bash
npm install
npm run prisma:generate
npm run prisma:migrate
npm run dev
```

### Step 4: Verify Server is Running

```bash
curl http://localhost:8080/health
```

Expected response:
```json
{
  "code": 200,
  "msg": "Server is healthy",
  "data": {
    "status": "ok",
    "timestamp": "2024-01-01T00:00:00.000Z",
    "version": "1.0.0"
  }
}
```

### Step 5: Test the API

**Create a visitor account:**
```bash
curl -X POST http://localhost:8080/api/visitor \
  -H "Content-Type: application/json" \
  -d '{"nickname":"TestPlayer"}'
```

**Response will include:**
- `user` object with user details
- `session` object with `mcbox_key`
- `gameservers` array

**Save the `mcbox_key` - you'll need it for authenticated requests!**

### Step 6: Create Your First Game

Replace `YOUR_MCBOX_KEY` with the key from previous step:

```bash
curl -X POST http://localhost:8080/api/game/create \
  -H "Content-Type: application/json" \
  -H "mcboxkey: YOUR_MCBOX_KEY" \
  -d '{
    "name": "My First Game",
    "game_mode": "survival",
    "game_map": "world",
    "max_players": 10
  }'
```

### Step 7: List Available Games

```bash
curl -X POST http://localhost:8080/api/game/list \
  -H "Content-Type: application/json" \
  -d '{}'
```

## 🎉 Done!

Your server is running and ready to use!

## What's Next?

### Connect Android App
1. Open your Android app
2. Change API base URL to `http://YOUR_SERVER_IP:8080`
3. Test login/game creation

### View Logs
```bash
docker-compose logs -f
```

### Stop Server
```bash
docker-compose down
```

### Restart Server
```bash
docker-compose restart
```

## Common Issues

**Port 3000 already in use?**
- Change `PORT` in .env to another port (e.g., 3001)

**Docker not found?**
- Install Docker Desktop: https://www.docker.com/products/docker-desktop

**Permission denied on Linux/Mac?**
```bash
chmod +x setup.sh
```

**Can't connect from other devices?**
- Check firewall settings
- Use server's actual IP address (not localhost)

## Need Help?

- **Full Documentation**: README.md
- **API Reference**: API.md
- **Deployment Guide**: DEPLOYMENT.md
- **Project Structure**: STRUCTURE.md

## Quick Reference

| Command | Description |
|---------|-------------|
| `docker-compose up -d` | Start server |
| `docker-compose down` | Stop server |
| `docker-compose logs -f` | View logs |
| `docker-compose restart` | Restart server |
| `npm run dev` | Start in dev mode |
| `curl http://localhost:8080/health` | Health check |

## Server Information

- **URL**: http://localhost:8080
- **Health Check**: GET /health
- **WebSocket**: ws://localhost:8080/socket.io/

Enjoy! 🎮
