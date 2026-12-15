#!/bin/bash

echo "======================================"
echo "Server Structure Verification"
echo "======================================"
echo ""

errors=0

# Check required directories
echo "Checking directories..."
dirs=("src" "src/config" "src/controllers" "src/middleware" "src/models" "src/routes" "src/services" "src/utils" "src/types" "prisma" "prisma/migrations" "logs")

for dir in "${dirs[@]}"; do
    if [ -d "$dir" ]; then
        echo "  ✓ $dir/"
    else
        echo "  ✗ $dir/ (missing)"
        ((errors++))
    fi
done

echo ""
echo "Checking required files..."

# Check required files
files=(
    "src/index.ts"
    "src/config/index.ts"
    "src/types/index.ts"
    "src/utils/logger.ts"
    "src/utils/helpers.ts"
    "src/utils/response.ts"
    "src/middleware/auth.ts"
    "src/middleware/errorHandler.ts"
    "src/middleware/rateLimiter.ts"
    "src/middleware/requestLogger.ts"
    "prisma/schema.prisma"
    "package.json"
    "tsconfig.json"
    "Dockerfile"
    "docker-compose.yml"
    ".env.example"
    "README.md"
)

for file in "${files[@]}"; do
    if [ -f "$file" ]; then
        echo "  ✓ $file"
    else
        echo "  ✗ $file (missing)"
        ((errors++))
    fi
done

echo ""
echo "Checking controller files..."
controllers=("auth" "comment" "feedback" "friend" "game" "payment" "shop" "system")

for controller in "${controllers[@]}"; do
    if [ -f "src/controllers/${controller}Controller.ts" ]; then
        echo "  ✓ src/controllers/${controller}Controller.ts"
    else
        echo "  ✗ src/controllers/${controller}Controller.ts (missing)"
        ((errors++))
    fi
done

echo ""
echo "Checking service files..."
services=("auth" "balance" "comment" "feedback" "friend" "game" "payment" "shop" "system")

for service in "${services[@]}"; do
    if [ -f "src/services/${service}Service.ts" ]; then
        echo "  ✓ src/services/${service}Service.ts"
    else
        echo "  ✗ src/services/${service}Service.ts (missing)"
        ((errors++))
    fi
done

echo ""
echo "Checking route files..."
routes=("auth" "comment" "feedback" "friend" "game" "payment" "shop" "system")

for route in "${routes[@]}"; do
    if [ -f "src/routes/${route}Routes.ts" ]; then
        echo "  ✓ src/routes/${route}Routes.ts"
    else
        echo "  ✗ src/routes/${route}Routes.ts (missing)"
        ((errors++))
    fi
done

echo ""
echo "======================================"
echo "Verification Complete"
echo "======================================"

if [ $errors -eq 0 ]; then
    echo "✓ All files and directories present!"
    echo ""
    echo "Server is ready to deploy."
    echo ""
    echo "Next steps:"
    echo "  1. Copy .env.example to .env"
    echo "  2. Update .env with your values"
    echo "  3. Run: docker-compose up -d"
    echo "     or: ./setup.sh (Linux/Mac)"
    echo "     or: setup.bat (Windows)"
    exit 0
else
    echo "✗ Found $errors missing file(s) or director(ies)"
    echo ""
    echo "Please check the errors above."
    exit 1
fi
