#!/bin/sh

mkdir -p data logs

# Gerar Prisma Client
echo "Gerando Prisma Client..."
npx prisma generate

# Aguardar PostgreSQL ficar pronto usando pg_isready
echo "Aguardando PostgreSQL ficar pronto..."
MAX_WAIT=120
ELAPSED=0

while [ $ELAPSED -lt $MAX_WAIT ]; do
  if pg_isready -h db -p 5432 -U multiplayer -d multiplayer_master; then
    echo "PostgreSQL está pronto!"
    break
  fi
  
  ELAPSED=$((ELAPSED+5))
  echo "Aguardando PostgreSQL... (${ELAPSED}s/${MAX_WAIT}s)"
  sleep 5
done

if [ $ELAPSED -ge $MAX_WAIT ]; then
  echo "WARNING: PostgreSQL não ficou pronto após ${MAX_WAIT}s!"
  echo "Iniciando o servidor mesmo assim..."
else
  # PostgreSQL está pronto, criar tabelas
  echo "Criando tabelas no PostgreSQL..."
  npx prisma db push --skip-generate --accept-data-loss
fi

# Iniciar o servidor
echo "Iniciando servidor..."
exec ts-node src/index.ts
