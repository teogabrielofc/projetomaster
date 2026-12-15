@echo off
echo ========================================
echo Buildando Docker do Multiplayer Master
echo ========================================
echo.

docker build -t teogabriel/projetomaster .

if %errorlevel% neq 0 (
    echo.
    echo ========================================
    echo ERRO: Build falhou!
    echo ========================================
    pause
    exit /b 1
)

echo.
echo ========================================
echo Build concluido com sucesso!
echo ========================================
echo.
echo Para rodar o container:
echo   docker-compose up -d
echo.
echo OU manualmente:
echo   docker run -d -p 3000:3000 -v %cd%/data:/app/data -v %cd%/logs:/app/logs --name projetomaster teogabriel/projetomaster
echo.

pause
