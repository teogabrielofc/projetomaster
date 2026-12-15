@echo off
echo ========================================
echo Mostrando logs do servidor
echo ========================================
echo.
echo Pressione Ctrl+C para sair
echo.

docker-compose logs -f

pause
