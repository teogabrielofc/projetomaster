@echo off
echo ========================================
echo Limpando cache e imagens Docker
echo ========================================
echo.
echo Isso vai apagar todos os containers, imagens e cache do Docker
echo.

choice /C SN /M "Tem certeza?"

if errorlevel 2 goto No

:Yes
echo Limpando...
docker system prune -af --volumes
echo.
echo Limpeza concluida!
pause
exit /b 0

:No
echo Cancelado.
pause
exit /b 0
