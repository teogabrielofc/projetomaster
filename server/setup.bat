@echo off
echo ======================================
echo Multiplayer Master Server Setup
echo ======================================
echo.

REM Check if .env exists
if not exist .env (
    echo Creating .env file from .env.example...
    copy .env.example .env > nul
    echo ✓ .env file created
    echo   Please update RONGCLOUD_APP_SECRET and JPUSH_MASTER_SECRET in .env
) else (
    echo ✓ .env file already exists
)

REM Check if Docker is installed
docker --version >nul 2>&1
if %errorlevel% neq 0 (
    echo ✗ Docker is not installed. Please install Docker Desktop first.
    echo   Visit: https://www.docker.com/products/docker-desktop
    pause
    exit /b 1
)

echo ✓ Docker is installed

REM Check if Docker Compose is installed
docker-compose --version >nul 2>&1
if %errorlevel% neq 0 (
    echo ✗ Docker Compose is not installed. Please install Docker Compose first.
    echo   Visit: https://docs.docker.com/compose/install/
    pause
    exit /b 1
)

echo ✓ Docker Compose is installed
echo.

echo Building Docker image...
docker-compose build
if %errorlevel% neq 0 (
    echo ✗ Docker build failed
    pause
    exit /b 1
)

echo ✓ Docker image built successfully
echo.

echo Starting containers...
docker-compose up -d
if %errorlevel% neq 0 (
    echo ✗ Failed to start containers
    pause
    exit /b 1
)

echo ✓ Containers started successfully
echo.

echo Waiting for server to be ready...
timeout /t 10 /nobreak >nul

echo ======================================
echo Setup Complete!
echo ======================================
echo.
echo Server is running at: http://localhost:8080
echo.
echo Useful commands:
echo   View logs:       docker-compose logs -f
echo   Stop server:     docker-compose down
echo   Restart server:  docker-compose restart
echo.
echo For more information, see README.md
echo.
pause
