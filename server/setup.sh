#!/bin/bash

echo "======================================"
echo "Multiplayer Master Server Setup"
echo "======================================"

# Check if .env exists
if [ ! -f .env ]; then
    echo "Creating .env file from .env.example..."
    cp .env.example .env
    
    # Generate secure JWT secret
    JWT_SECRET=$(openssl rand -hex 64)
    sed -i "s/your-super-secret-jwt-key-change-in-production/$JWT_SECRET/g" .env
    
    echo "✓ .env file created with secure JWT secret"
    echo "  Please update RONGCLOUD_APP_SECRET and JPUSH_MASTER_SECRET in .env"
else
    echo "✓ .env file already exists"
fi

# Check if Docker is installed
if ! command -v docker &> /dev/null; then
    echo "✗ Docker is not installed. Please install Docker first."
    echo "  Visit: https://docs.docker.com/get-docker/"
    exit 1
fi

echo "✓ Docker is installed"

# Check if Docker Compose is installed
if ! command -v docker-compose &> /dev/null; then
    echo "✗ Docker Compose is not installed. Please install Docker Compose first."
    echo "  Visit: https://docs.docker.com/compose/install/"
    exit 1
fi

echo "✓ Docker Compose is installed"

echo ""
echo "Building Docker image..."
docker-compose build

if [ $? -ne 0 ]; then
    echo "✗ Docker build failed"
    exit 1
fi

echo "✓ Docker image built successfully"

echo ""
echo "Starting containers..."
docker-compose up -d

if [ $? -ne 0 ]; then
    echo "✗ Failed to start containers"
    exit 1
fi

echo "✓ Containers started successfully"

echo ""
echo "Waiting for server to be ready..."
sleep 10

# Check if server is responding
if curl -s http://localhost:8080/health > /dev/null; then
    echo "✓ Server is running and healthy"
else
    echo "⚠ Server started but health check failed. Check logs with: docker-compose logs"
fi

echo ""
echo "======================================"
echo "Setup Complete!"
echo "======================================"
echo ""
echo "Server is running at: http://localhost:8080"
echo ""
echo "Useful commands:"
echo "  View logs:       docker-compose logs -f"
echo "  Stop server:     docker-compose down"
echo "  Restart server:  docker-compose restart"
echo "  Access database: npm run prisma:studio (outside docker)"
echo ""
echo "For more information, see README.md"
echo ""
