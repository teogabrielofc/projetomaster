@echo off
echo ========================================
echo Iniciando Multiplayer Master Server
echo ========================================
echo.

docker-compose up -d

if %errorlevel% neq 0 (
    echo.
    echo ERRO: Falha ao iniciar container!
    pause
    exit /b 1
)

echo.
echo Servidor iniciado!
echo.
echo Ver logs: docker-compose logs -f
echo Parar: docker-compose down
echo Status: docker-compose ps
echo Testar: curl http://localhost:3000/health
echo.

pause
