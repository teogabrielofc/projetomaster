@echo off
echo ======================================
echo Server Structure Verification
echo ======================================
echo.

setlocal enabledelayedexpansion
set errors=0

echo Checking directories...

if exist "src" (
    echo   ✓ src/
) else (
    echo   ✗ src/ ^(missing^)
    set /a errors+=1
)

if exist "src\config" (
    echo   ✓ src\config\
) else (
    echo   ✗ src\config\ ^(missing^)
    set /a errors+=1
)

if exist "src\controllers" (
    echo   ✓ src\controllers\
) else (
    echo   ✗ src\controllers\ ^(missing^)
    set /a errors+=1
)

if exist "src\middleware" (
    echo   ✓ src\middleware\
) else (
    echo   ✗ src\middleware\ ^(missing^)
    set /a errors+=1
)

if exist "src\routes" (
    echo   ✓ src\routes\
) else (
    echo   ✗ src\routes\ ^(missing^)
    set /a errors+=1
)

if exist "src\services" (
    echo   ✓ src\services\
) else (
    echo   ✗ src\services\ ^(missing^)
    set /a errors+=1
)

if exist "src\utils" (
    echo   ✓ src\utils\
) else (
    echo   ✗ src\utils\ ^(missing^)
    set /a errors+=1
)

if exist "src\types" (
    echo   ✓ src\types\
) else (
    echo   ✗ src\types\ ^(missing^)
    set /a errors+=1
)

if exist "prisma" (
    echo   ✓ prisma\
) else (
    echo   ✗ prisma\ ^(missing^)
    set /a errors+=1
)

if exist "logs" (
    echo   ✓ logs\
) else (
    echo   ⚠ logs\ ^(will be created automatically^)
)

echo.
echo Checking required files...

if exist "src\index.ts" (
    echo   ✓ src\index.ts
) else (
    echo   ✗ src\index.ts ^(missing^)
    set /a errors+=1
)

if exist "src\config\index.ts" (
    echo   ✓ src\config\index.ts
) else (
    echo   ✗ src\config\index.ts ^(missing^)
    set /a errors+=1
)

if exist "src\types\index.ts" (
    echo   ✓ src\types\index.ts
) else (
    echo   ✗ src\types\index.ts ^(missing^)
    set /a errors+=1
)

if exist "src\utils\logger.ts" (
    echo   ✓ src\utils\logger.ts
) else (
    echo   ✗ src\utils\logger.ts ^(missing^)
    set /a errors+=1
)

if exist "src\utils\helpers.ts" (
    echo   ✓ src\utils\helpers.ts
) else (
    echo   ✗ src\utils\helpers.ts ^(missing^)
    set /a errors+=1
)

if exist "src\utils\response.ts" (
    echo   ✓ src\utils\response.ts
) else (
    echo   ✗ src\utils\response.ts ^(missing^)
    set /a errors+=1
)

if exist "src\middleware\auth.ts" (
    echo   ✓ src\middleware\auth.ts
) else (
    echo   ✗ src\middleware\auth.ts ^(missing^)
    set /a errors+=1
)

if exist "src\middleware\errorHandler.ts" (
    echo   ✓ src\middleware\errorHandler.ts
) else (
    echo   ✗ src\middleware\errorHandler.ts ^(missing^)
    set /a errors+=1
)

if exist "src\middleware\rateLimiter.ts" (
    echo   ✓ src\middleware\rateLimiter.ts
) else (
    echo   ✗ src\middleware\rateLimiter.ts ^(missing^)
    set /a errors+=1
)

if exist "src\middleware\requestLogger.ts" (
    echo   ✓ src\middleware\requestLogger.ts
) else (
    echo   ✗ src\middleware\requestLogger.ts ^(missing^)
    set /a errors+=1
)

if exist "prisma\schema.prisma" (
    echo   ✓ prisma\schema.prisma
) else (
    echo   ✗ prisma\schema.prisma ^(missing^)
    set /a errors+=1
)

if exist "package.json" (
    echo   ✓ package.json
) else (
    echo   ✗ package.json ^(missing^)
    set /a errors+=1
)

if exist "tsconfig.json" (
    echo   ✓ tsconfig.json
) else (
    echo   ✗ tsconfig.json ^(missing^)
    set /a errors+=1
)

if exist "Dockerfile" (
    echo   ✓ Dockerfile
) else (
    echo   ✗ Dockerfile ^(missing^)
    set /a errors+=1
)

if exist "docker-compose.yml" (
    echo   ✓ docker-compose.yml
) else (
    echo   ✗ docker-compose.yml ^(missing^)
    set /a errors+=1
)

if exist ".env.example" (
    echo   ✓ .env.example
) else (
    echo   ✗ .env.example ^(missing^)
    set /a errors+=1
)

if exist "README.md" (
    echo   ✓ README.md
) else (
    echo   ✗ README.md ^(missing^)
    set /a errors+=1
)

echo.
echo Checking controller files...

if exist "src\controllers\authController.ts" (
    echo   ✓ src\controllers\authController.ts
) else (
    echo   ✗ src\controllers\authController.ts ^(missing^)
    set /a errors+=1
)

if exist "src\controllers\commentController.ts" (
    echo   ✓ src\controllers\commentController.ts
) else (
    echo   ✗ src\controllers\commentController.ts ^(missing^)
    set /a errors+=1
)

if exist "src\controllers\feedbackController.ts" (
    echo   ✓ src\controllers\feedbackController.ts
) else (
    echo   ✗ src\controllers\feedbackController.ts ^(missing^)
    set /a errors+=1
)

if exist "src\controllers\friendController.ts" (
    echo   ✓ src\controllers\friendController.ts
) else (
    echo   ✗ src\controllers\friendController.ts ^(missing^)
    set /a errors+=1
)

if exist "src\controllers\gameController.ts" (
    echo   ✓ src\controllers\gameController.ts
) else (
    echo   ✗ src\controllers\gameController.ts ^(missing^)
    set /a errors+=1
)

if exist "src\controllers\paymentController.ts" (
    echo   ✓ src\controllers\paymentController.ts
) else (
    echo   ✗ src\controllers\paymentController.ts ^(missing^)
    set /a errors+=1
)

if exist "src\controllers\shopController.ts" (
    echo   ✓ src\controllers\shopController.ts
) else (
    echo   ✗ src\controllers\shopController.ts ^(missing^)
    set /a errors+=1
)

if exist "src\controllers\systemController.ts" (
    echo   ✓ src\controllers\systemController.ts
) else (
    echo   ✗ src\controllers\systemController.ts ^(missing^)
    set /a errors+=1
)

echo.
echo Checking service files...

if exist "src\services\authService.ts" (
    echo   ✓ src\services\authService.ts
) else (
    echo   ✗ src\services\authService.ts ^(missing^)
    set /a errors+=1
)

if exist "src\services\balanceService.ts" (
    echo   ✓ src\services\balanceService.ts
) else (
    echo   ✗ src\services\balanceService.ts ^(missing^)
    set /a errors+=1
)

if exist "src\services\commentService.ts" (
    echo   ✓ src\services\commentService.ts
) else (
    echo   ✗ src\services\commentService.ts ^(missing^)
    set /a errors+=1
)

if exist "src\services\feedbackService.ts" (
    echo   ✓ src\services\feedbackService.ts
) else (
    echo   ✗ src\services\feedbackService.ts ^(missing^)
    set /a errors+=1
)

if exist "src\services\friendService.ts" (
    echo   ✓ src\services\friendService.ts
) else (
    echo   ✗ src\services\friendService.ts ^(missing^)
    set /a errors+=1
)

if exist "src\services\gameService.ts" (
    echo   ✓ src\services\gameService.ts
) else (
    echo   ✗ src\services\gameService.ts ^(missing^)
    set /a errors+=1
)

if exist "src\services\paymentService.ts" (
    echo   ✓ src\services\paymentService.ts
) else (
    echo   ✗ src\services\paymentService.ts ^(missing^)
    set /a errors+=1
)

if exist "src\services\shopService.ts" (
    echo   ✓ src\services\shopService.ts
) else (
    echo   ✗ src\services\shopService.ts ^(missing^)
    set /a errors+=1
)

if exist "src\services\systemService.ts" (
    echo   ✓ src\services\systemService.ts
) else (
    echo   ✗ src\services\systemService.ts ^(missing^)
    set /a errors+=1
)

echo.
echo Checking route files...

if exist "src\routes\authRoutes.ts" (
    echo   ✓ src\routes\authRoutes.ts
) else (
    echo   ✗ src\routes\authRoutes.ts ^(missing^)
    set /a errors+=1
)

if exist "src\routes\commentRoutes.ts" (
    echo   ✓ src\routes\commentRoutes.ts
) else (
    echo   ✗ src\routes\commentRoutes.ts ^(missing^)
    set /a errors+=1
)

if exist "src\routes\feedbackRoutes.ts" (
    echo   ✓ src\routes\feedbackRoutes.ts
) else (
    echo   ✗ src\routes\feedbackRoutes.ts ^(missing^)
    set /a errors+=1
)

if exist "src\routes\friendRoutes.ts" (
    echo   ✓ src\routes\friendRoutes.ts
) else (
    echo   ✗ src\routes\friendRoutes.ts ^(missing^)
    set /a errors+=1
)

if exist "src\routes\gameRoutes.ts" (
    echo   ✓ src\routes\gameRoutes.ts
) else (
    echo   ✗ src\routes\gameRoutes.ts ^(missing^)
    set /a errors+=1
)

if exist "src\routes\paymentRoutes.ts" (
    echo   ✓ src\routes\paymentRoutes.ts
) else (
    echo   ✗ src\routes\paymentRoutes.ts ^(missing^)
    set /a errors+=1
)

if exist "src\routes\shopRoutes.ts" (
    echo   ✓ src\routes\shopRoutes.ts
) else (
    echo   ✗ src\routes\shopRoutes.ts ^(missing^)
    set /a errors+=1
)

if exist "src\routes\systemRoutes.ts" (
    echo   ✓ src\routes\systemRoutes.ts
) else (
    echo   ✗ src\routes\systemRoutes.ts ^(missing^)
    set /a errors+=1
)

echo.
echo ======================================
echo Verification Complete
echo ======================================

if %errors%==0 (
    echo ✓ All files and directories present^!
    echo.
    echo Server is ready to deploy.
    echo.
    echo Next steps:
    echo   1. Copy .env.example to .env
    echo   2. Update .env with your values
    echo   3. Run: docker-compose up -d
    echo      or: setup.bat ^(Windows^)
    echo.
) else (
    echo ✗ Found %errors% missing file^(s^) or director^(ies^)
    echo.
    echo Please check the errors above.
)

pause
