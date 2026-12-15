# Deployment Guide for Multiplayer Master Server

This guide covers deploying the Multiplayer Master server in production.

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Docker Deployment](#docker-deployment)
3. [Manual Deployment](#manual-deployment)
4. [Environment Configuration](#environment-configuration)
5. [Database Management](#database-management)
6. [Monitoring & Logging](#monitoring--logging)
7. [Security Checklist](#security-checklist)
8. [Troubleshooting](#troubleshooting)

## Prerequisites

- Docker 20.10+ and Docker Compose 2.0+ (for Docker deployment)
- Node.js 18+ and npm 9+ (for manual deployment)
- At least 512MB RAM and 1GB disk space
- Port 8080 available on the server

## Docker Deployment (Recommended)

### 1. Clone and Prepare

```bash
git clone <repository-url>
cd server
```

### 2. Configure Environment

```bash
cp .env.example .env
nano .env  # Edit with your production values
```

**Important**: Update these values in production:
- `JWT_SECRET` - Use a strong, random 64+ character string
- `RONGCLOUD_APP_SECRET` - Your actual RongCloud secret
- `JPUSH_MASTER_SECRET` - Your actual JPush secret

### 3. Build and Start

```bash
docker-compose up -d --build
```

This will:
- Build the Docker image
- Create and start the container
- Initialize the database
- Start the server on port 8080

### 4. Verify Deployment

```bash
docker-compose ps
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

### 5. Seed Initial Data

```bash
docker-compose exec app npm run prisma:seed
```

## Manual Deployment

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
nano .env
```

### 3. Setup Database

```bash
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
```

### 4. Build for Production

```bash
npm run build
```

### 5. Start Server

```bash
NODE_ENV=production npm start
```

Or use a process manager like PM2:

```bash
npm install -g pm2
pm2 start dist/index.js --name "multiplayer-master"
pm2 save
pm2 startup
```

## Environment Configuration

### Required Variables

| Variable | Description | Production Value |
|----------|-------------|------------------|
| NODE_ENV | Environment mode | `production` |
| PORT | Server port | `3000` |
| DATABASE_URL | Database URL | `file:./data/dev.db` |
| JWT_SECRET | JWT signing key | **Generate secure key** |
| RONGCLOUD_APP_KEY | RongCloud app key | Your app key |
| RONGCLOUD_APP_SECRET | RongCloud secret | Your app secret |
| JPUSH_APP_KEY | JPush app key | Your app key |
| JPUSH_MASTER_SECRET | JPush secret | Your secret |

### Generate Secure JWT Secret

```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

## Database Management

### Backup Database

```bash
# Docker
docker-compose exec app cp data/dev.db data/dev.db.backup

# Manual
cp data/dev.db data/dev.db.backup
```

### Restore Database

```bash
# Docker
docker-compose exec app cp data/dev.db.backup data/dev.db

# Manual
cp data/dev.db.backup data/dev.db
```

### View Database with Prisma Studio

```bash
npm run prisma:studio
```

## Monitoring & Logging

### View Logs

```bash
# Docker
docker-compose logs -f

# Manual (PM2)
pm2 logs multiplayer-master

# Manual (direct)
tail -f logs/combined.log
tail -f logs/error.log
```

### Monitoring Endpoints

- Health Check: `GET /health`
- Server Info: `GET /health` (includes version and timestamp)

### Log Locations

- **Docker**: `/app/logs/` in container, mounted to `./logs/`
- **Manual**: `./logs/combined.log` and `./logs/error.log`

## Security Checklist

Before deploying to production, ensure:

- [ ] All environment secrets are changed from defaults
- [ ] JWT_SECRET is a strong, random string
- [ ] Database file is not in a publicly accessible directory
- [ ] HTTPS/TLS is configured (use reverse proxy)
- [ ] Firewall rules allow only necessary ports
- [ ] Regular backups are configured
- [ ] Rate limiting is enabled (already configured)
- [ ] CORS is properly configured for your domain
- [ ] Input validation is in place (already implemented)
- [ ] Error logging is enabled (already configured)

### Reverse Proxy Configuration (Nginx)

```nginx
server {
    listen 80;
    server_name your-domain.com;

    location / {
        proxy_pass http://localhost:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_cache_bypass $http_upgrade;
    }

    location /socket.io/ {
        proxy_pass http://localhost:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

### Enable HTTPS with Let's Encrypt

```bash
sudo apt-get install certbot python3-certbot-nginx
sudo certbot --nginx -d your-domain.com
```

## Troubleshooting

### Server Won't Start

1. Check logs:
   ```bash
   docker-compose logs
   ```

2. Verify environment variables:
   ```bash
   docker-compose config
   ```

3. Check port availability:
   ```bash
   netstat -tlnp | grep 3000
   ```

### Database Issues

1. Check database file permissions:
   ```bash
   ls -la data/dev.db
   ```

2. Reset database (WARNING: deletes all data):
   ```bash
   docker-compose exec app rm data/dev.db
   docker-compose exec app npm run prisma:migrate
   docker-compose exec app npm run prisma:seed
   ```

### WebSocket Connection Issues

1. Verify reverse proxy configuration includes WebSocket support
2. Check firewall allows WebSocket connections
3. Verify CORS settings allow your client domain

### Performance Issues

1. Check CPU/Memory usage:
   ```bash
   docker stats
   ```

2. Review error logs for patterns:
   ```bash
   docker-compose logs app | grep ERROR
   ```

3. Consider scaling (run multiple instances behind load balancer)

## Scaling

### Using Docker Compose with Multiple Instances

```yaml
# docker-compose.override.yml
services:
  app:
    deploy:
      replicas: 3
```

### Using Kubernetes

Create a deployment and service:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: multiplayer-master
spec:
  replicas: 3
  selector:
    matchLabels:
      app: multiplayer-master
  template:
    metadata:
      labels:
        app: multiplayer-master
    spec:
      containers:
      - name: app
        image: multiplayer-master:latest
        ports:
        - containerPort: 3000
---
apiVersion: v1
kind: Service
metadata:
  name: multiplayer-master
spec:
  selector:
    app: multiplayer-master
  ports:
  - port: 80
    targetPort: 3000
  type: LoadBalancer
```

## Updates & Maintenance

### Update Application

```bash
# Docker
git pull
docker-compose down
docker-compose up -d --build

# Manual
git pull
npm install
npm run build
pm2 restart multiplayer-master
```

### Database Migration

```bash
# Docker
docker-compose exec app npm run prisma:migrate

# Manual
npm run prisma:migrate
```

## Support

For issues and questions:
- Check logs in `./logs/`
- Review the main README.md
- Open an issue on GitHub
